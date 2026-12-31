import {
  readQuestion,
  blockedResponse,
  servfail,
  cnameTargets,
  normalizeQuery,
  withoutOpt,
  prepareAnswer,
  extendedRcode,
  edeOptions,
  EDE_BLOCKED,
  respond,
  badVersion,
  EXTENDED_BADVERS,
  decrementTtl,
  setTtl,
  QUERY_TYPES
} from "./dns.js";
import { decide } from "./blocklist.js";
import { resolve } from "./upstream.js";
import snapshot from "./state-snapshot.json";

const CACHE_TTL_MS = 180000;
const D1_RETRY_MS = 5000;
const BLOCK_TTL = 60;
const TTL_FLOOR = 60;
const TTL_CEILING = 3600;
const DEFAULT_RESOLVER = "https://cloudflare-dns.com/dns-query";
const MAX_MESSAGE_BYTES = 4096;
export const LOG_RETENTION_MS = 86400000;
const HOUR_MS = 3600000;
const BLOCK_LOG_BUCKET_MS = 15 * 60000;
const SEEN_INTERVAL_MS = 300000;

const ANSWER_CACHE_MAX = 4000;
const FAILURE_TTL_MS = 1000;
const STALE_GRACE_MS = 24 * 3600000;
const STALE_TTL = 30;
const REFRESH_GAP_MS = 5000;

const answers = new Map();
const failures = new Map();

const rcodeOf = (body) => body[3] & 0x0f;

function cacheKey(question, client, resolver) {
  return `${resolver}|${question.name}|${question.type}|${question.class}|${client.dnssecOk ? 1 : 0}${client.checkingDisabled ? 1 : 0}${client.authenticData ? 1 : 0}${client.recursionDesired ? 1 : 0}`;
}

function remember(key, body, ttl, targets) {
  const now = Date.now();
  if (answers.size >= ANSWER_CACHE_MAX) answers.delete(answers.keys().next().value);
  answers.delete(key);
  answers.set(key, { body, storedAt: now, expires: now + ttl * 1000, targets });
}

function rememberFailure(key, outcome) {
  if (failures.size >= ANSWER_CACHE_MAX) failures.delete(failures.keys().next().value);
  failures.delete(key);
  failures.set(key, { ...outcome, expires: Date.now() + FAILURE_TTL_MS });
}

function acceptAnswer(key, fresh) {
  const outcome = prepareAnswer(fresh, TTL_FLOOR, TTL_CEILING);
  if (!outcome) return null;
  remember(key, outcome.answer, outcome.life, outcome.targets);
  return outcome;
}

async function resolveUpstream(key, resolver, forward) {
  const fresh = await resolve(resolver, forward);
  if (fresh.body) {
    const outcome = acceptAnswer(key, fresh.body);
    if (outcome) return { body: outcome.answer, life: outcome.life, targets: outcome.targets, failure: null, cacheable: true };
  }
  rememberFailure(key, fresh);
  return { body: fresh.body, life: 0, targets: null, failure: fresh.failure, cacheable: false };
}

function cloakedByTargets(targets, active, rules) {
  if (!active || !targets || targets.length === 0) return null;
  for (const target of targets) {
    const result = decide(target, rules);
    if (result.action === "block") return result;
  }
  return null;
}

function adopt(source, message, question) {
  const body = new Uint8Array(source);
  body[0] = message[0];
  body[1] = message[1];
  body.set(message.subarray(12, question.end), 12);
  return body;
}

function replay(entry, message, question, age) {
  const body = adopt(entry.body, message, question);
  return age === null ? setTtl(body, STALE_TTL) : decrementTtl(body, age);
}

const LOG_MEMORY = 20000;
const seen = new Map();
const logged = new Map();

function firstInBucket(key, bucket) {
  if (logged.get(key) === bucket) return false;
  if (logged.size >= LOG_MEMORY) logged.clear();
  logged.set(key, bucket);
  return true;
}

let cache = { at: 0, settings: null, rules: null, tokens: null };
let d1DownUntil = 0;

const SNAPSHOT = {
  settings: {
    enabled: snapshot.enabled,
    pausedUntil: 0,
    resolver: snapshot.resolver || DEFAULT_RESOLVER,
    logEnabled: Boolean(snapshot.logEnabled)
  },
  rules: { allow: new Set(snapshot.allow), block: new Set(snapshot.block) },
  tokens: new Set(snapshot.tokens)
};

const API_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  vary: "sec-fetch-dest, sec-fetch-mode, sec-fetch-site",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY"
};

export const json = (body, status = 200) => Response.json(body, { status, headers: API_HEADERS });

const dnsResponse = (body, ttl) =>
  new Response(body, {
    headers: {
      "content-type": "application/dns-message",
      "cache-control": ttl > 0 ? `max-age=${ttl}` : "no-store",
      "x-content-type-options": "nosniff"
    }
  });

let refreshedAt = 0;
let generation = 0;
let freshRead = false;

export const formatSettings = (row, env) => ({
  enabled: Boolean(row?.enabled),
  pausedUntil: Number(row?.paused_until) || 0,
  resolver: row?.resolver || DEFAULT_RESOLVER,
  logEnabled: Boolean(row?.log_enabled),
  deployHookSet: Boolean(env.DEPLOY_HOOK)
});

async function fetchState(env, primary = false) {
  const current = generation;
  const db = env.DB.withSession ? env.DB.withSession(primary || freshRead ? "first-primary" : "first-unconstrained") : env.DB;
  const [settingsRows, rules, devices] = await db.batch([
    db.prepare("SELECT enabled, resolver, log_enabled, paused_until FROM settings WHERE id = 1"),
    db.prepare("SELECT host, action FROM rules"),
    db.prepare("SELECT token FROM devices")
  ]);
  const allow = new Set();
  const block = new Set();
  for (const row of rules.results || []) (row.action === "allow" ? allow : block).add(row.host);
  const next = {
    at: Date.now(),
    settings: formatSettings(settingsRows.results?.[0], env),
    rules: { allow, block },
    tokens: new Set((devices.results || []).map((row) => row.token))
  };
  d1DownUntil = 0;
  if (current === generation) {
    cache = next;
    freshRead = false;
  }
  return next;
}

export function loadState(env) {
  return fetchState(env, true);
}

function refreshState(env) {
  return fetchState(env, false).catch(() => {
    d1DownUntil = Date.now() + D1_RETRY_MS;
    return null;
  });
}

async function dnsState(env, ctx) {
  const now = Date.now();
  if (now < d1DownUntil) return cache.settings ? cache : SNAPSHOT;
  if (cache.settings && now - cache.at < CACHE_TTL_MS) return cache;
  if (!cache.settings) return (await refreshState(env)) || SNAPSHOT;
  if (now - refreshedAt >= D1_RETRY_MS) {
    refreshedAt = now;
    ctx.waitUntil(refreshState(env));
  }
  return cache;
}

export function invalidate() {
  generation += 1;
  freshRead = true;
  refreshedAt = 0;
  d1DownUntil = 0;
  cache = { at: 0, settings: null, rules: null, tokens: null };
}

async function readMessage(request, url) {
  if (request.method === "POST") {
    const message = await request.bytes();
    return message.length > 0 && message.length <= MAX_MESSAGE_BYTES ? message : null;
  }
  const encoded = url.searchParams.get("dns");
  if (!encoded) return null;
  try {
    const bytes = Uint8Array.fromBase64(encoded, { alphabet: "base64url" });
    return bytes.length > 0 && bytes.length <= MAX_MESSAGE_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function logQuery(env, entry) {
  return env.DB.prepare(
    "INSERT INTO queries (at, token, name, type, action, source, rule) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
  )
    .bind(entry.at, entry.token, entry.name, entry.type, entry.action, entry.source, entry.rule)
    .run()
    .catch(() => {});
}

const protectionActive = (settings, now) => settings.enabled && !(settings.pausedUntil > now);

export async function handleDns(request, env, ctx, url, token) {
  const started = Date.now();
  const { settings, rules, tokens } = await dnsState(env, ctx);
  if (!tokens.has(token)) return json({ error: "unknown_device" }, 403);

  const message = await readMessage(request, url);
  if (!message) return json({ error: "bad_request" }, 400);
  const question = readQuestion(message);
  if (!question || (message[2] & 0x80) !== 0 || ((message[2] >> 3) & 0x0f) !== 0) return json({ error: "bad_query" }, 400);
  const logName = question.name || ".";
  const type = QUERY_TYPES[question.type] || String(question.type);

  const active = protectionActive(settings, started);
  const verdict = active ? decide(question.name, rules) : { action: "allow", rule: null, source: "off" };
  const allowed = verdict.source === "allow";
  const { forward, client } = normalizeQuery(message, question);
  if (client.edns && client.version !== 0) return dnsResponse(respond(badVersion(message, question), client, EXTENDED_BADVERS), 0);

  let body;
  let ttl = BLOCK_TTL;
  let failure = null;
  let extended = 0;
  let options = [];

  if (verdict.action === "block") {
    body = blockedResponse(message, question, BLOCK_TTL);
    options = [EDE_BLOCKED];
  } else {
    const key = cacheKey(question, client, settings.resolver);
    const entry = answers.get(key);
    const usable = entry && entry.body.length >= question.end;
    let targets = null;

    if (usable && started < entry.expires) {
      body = replay(entry, message, question, Math.floor((started - entry.storedAt) / 1000));
      ttl = Math.max(1, Math.ceil((entry.expires - started) / 1000));
      targets = entry.targets;
      if (verdict.source === "none") verdict.source = "cache";
    } else if (usable && started < entry.expires + STALE_GRACE_MS) {
      body = replay(entry, message, question, null);
      ttl = STALE_TTL;
      targets = entry.targets;
      if (verdict.source === "none") verdict.source = "stale";
      if (started - (entry.refreshedAt || 0) >= REFRESH_GAP_MS) {
        entry.refreshedAt = started;
        ctx.waitUntil(
          resolve(settings.resolver, forward).then((fresh) => {
            if (fresh.body) acceptAnswer(key, fresh.body);
          })
        );
      }
    } else {
      const known = failures.get(key);
      const replayed = Boolean(known && started < known.expires);
      const fresh = replayed
        ? { body: known.body, life: 0, targets: null, failure: known.failure, cacheable: false }
        : await resolveUpstream(key, settings.resolver, forward);
      failure = fresh.failure;
      if (!fresh.body) {
        body = servfail(message, question);
        ttl = 0;
        if (!replayed) console.error(JSON.stringify({ servfail: { name: logName, type, failure, ms: Date.now() - started } }));
      } else if (!fresh.cacheable) {
        extended = extendedRcode(fresh.body);
        failure = (fresh.body[2] & 0x02) !== 0 ? "upstream_truncated" : `upstream_rcode_${(extended << 4) | rcodeOf(fresh.body)}`;
        options = edeOptions(fresh.body);
        const stripped = withoutOpt(fresh.body);
        body = stripped.length >= question.end ? adopt(stripped, message, question) : stripped;
        targets = cnameTargets(body);
        ttl = 0;
        if (!replayed) console.error(JSON.stringify({ servfail: { name: logName, type, failure, ms: Date.now() - started } }));
      } else {
        ttl = fresh.life;
        targets = fresh.targets;
        body = fresh.body.length >= question.end ? adopt(fresh.body, message, question) : fresh.body;
      }
    }

    const cloaked = allowed ? null : cloakedByTargets(targets, active, rules);
    if (cloaked) {
      failure = null;
      verdict.action = "block";
      verdict.rule = cloaked.rule;
      verdict.source = "cname";
      body = blockedResponse(message, question, BLOCK_TTL);
      ttl = BLOCK_TTL;
      extended = 0;
      options = [EDE_BLOCKED];
    }
  }

  const action = verdict.action;
  const bucket = Math.floor(started / (action === "block" ? BLOCK_LOG_BUCKET_MS : HOUR_MS));

  if (!failure) {
    const key = `${token}|${logName}|${action}`;
    const entry = { at: started, token, name: logName, type, action, source: verdict.source, rule: verdict.rule };
    if (settings.logEnabled && firstInBucket(key, bucket)) ctx.waitUntil(logQuery(env, entry));
  }
  if (started - (seen.get(token) || 0) >= SEEN_INTERVAL_MS) {
    seen.set(token, started);
    ctx.waitUntil(
      env.DB.prepare("UPDATE devices SET last_seen_at = ?2 WHERE token = ?1").bind(token, started).run().catch(() => {})
    );
  }

  return dnsResponse(respond(body, client, extended, options), ttl);
}
