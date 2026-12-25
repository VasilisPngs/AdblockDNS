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
import { isPublicHost, parseResolver, probe, resolve } from "./upstream.js";
import { checkAccess } from "./access.js";
import { HOST, listVersion } from "./listmeta.js";
import meta from "./blocklist-meta.json";
import snapshot from "./state-snapshot.json";

const CACHE_TTL_MS = 15000;
const D1_RETRY_MS = 5000;
const STATE_SHARE_MS = 500;
const INFLIGHT_SHARE_MS = 500;
const BLOCK_TTL = 60;
const TTL_FLOOR = 60;
const TTL_CEILING = 3600;
const DEFAULT_RESOLVER = "https://cloudflare-dns.com/dns-query";
const MAX_MESSAGE_BYTES = 4096;
const LOG_LIMIT = 200;
const LOG_RETENTION_MS = 86400000;
const HOUR_MS = 3600000;
const BLOCK_LOG_BUCKET_MS = 15 * 60000;
const MAX_PAUSE_MS = 24 * 3600000;
const SEEN_INTERVAL_MS = 300000;

const ANSWER_CACHE_MAX = 4000;
const FAILURE_TTL_MS = 1000;
const STALE_GRACE_MS = 24 * 3600000;
const STALE_TTL = 30;
const REFRESH_GAP_MS = 5000;
const LIST_HEAD_TIMEOUT_MS = 5000;

const answers = new Map();
const failures = new Map();
const inflight = new Map();

const rcodeOf = (body) => body[3] & 0x0f;

function cacheKey(question, client, resolver) {
  return `${resolver}|${question.name}|${question.type}|${question.class}|${client.dnssecOk ? 1 : 0}${client.checkingDisabled ? 1 : 0}`;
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

async function resolveOnce(key, resolver, forward) {
  const fresh = await resolve(resolver, forward);
  if (fresh.body) {
    const outcome = acceptAnswer(key, fresh.body);
    if (outcome) return { body: outcome.answer, life: outcome.life, targets: outcome.targets, failure: null, cacheable: true };
  }
  rememberFailure(key, fresh);
  return { body: fresh.body, life: 0, targets: null, failure: fresh.failure, cacheable: false };
}

function followUpstream(entry, key, resolver, forward, wait) {
  let timer;
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(reject, wait);
  });
  return Promise.race([entry.promise.then((outcome) => ({ outcome, shared: true })), expired])
    .finally(() => clearTimeout(timer))
    .catch(() => resolveOnce(key, resolver, forward).then((outcome) => ({ outcome, shared: false })));
}

function resolveUpstream(key, resolver, forward, ctx) {
  const now = Date.now();
  const active = inflight.get(key);
  if (active && now - active.at < INFLIGHT_SHARE_MS) {
    return followUpstream(active, key, resolver, forward, active.at + INFLIGHT_SHARE_MS - now);
  }
  const entry = { at: now, promise: resolveOnce(key, resolver, forward) };
  const clear = () => {
    if (inflight.get(key) === entry) inflight.delete(key);
  };
  entry.promise.then(clear, clear);
  ctx.waitUntil(entry.promise);
  inflight.set(key, entry);
  return entry.promise.then((outcome) => ({ outcome, shared: false }));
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

const json = (body, status = 200) => Response.json(body, { status, headers: API_HEADERS });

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
let loading = null;

const formatSettings = (row, env) => ({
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
  if (current === generation) {
    cache = next;
    freshRead = false;
  }
  return next;
}

function followState(entry, env, primary, wait) {
  let timer;
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(reject, wait);
  });
  return Promise.race([entry.promise, expired])
    .finally(() => clearTimeout(timer))
    .catch(() => fetchState(env, primary));
}

function readState(env, ctx, primary = false) {
  const now = Date.now();
  if (loading && (!primary || loading.primary) && loading.generation === generation && now - loading.at < STATE_SHARE_MS) {
    return followState(loading, env, primary, loading.at + STATE_SHARE_MS - now);
  }
  const entry = { generation, primary: primary || freshRead, at: now, promise: fetchState(env, primary) };
  const clear = () => {
    if (loading === entry) loading = null;
  };
  entry.promise.then(clear, clear);
  ctx.waitUntil(entry.promise.catch(() => {}));
  loading = entry;
  return entry.promise;
}

function loadState(env, ctx) {
  return readState(env, ctx, true);
}

function refreshState(env, ctx) {
  return readState(env, ctx, false).catch(() => {
    d1DownUntil = Date.now() + D1_RETRY_MS;
    return null;
  });
}

async function dnsState(env, ctx) {
  const now = Date.now();
  if (now < d1DownUntil) return cache.settings ? cache : SNAPSHOT;
  if (cache.settings && now - cache.at < CACHE_TTL_MS) return cache;
  if (!cache.settings) return (await refreshState(env, ctx)) || SNAPSHOT;
  if (now - refreshedAt >= D1_RETRY_MS) {
    refreshedAt = now;
    ctx.waitUntil(refreshState(env, ctx));
  }
  return cache;
}

function invalidate() {
  generation += 1;
  freshRead = true;
  refreshedAt = 0;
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

async function handleDns(request, env, ctx, url, token) {
  const started = Date.now();
  const { settings, rules, tokens } = await dnsState(env, ctx);
  if (!tokens.has(token)) return json({ error: "unknown_device" }, 403);

  const message = await readMessage(request, url);
  if (!message) return json({ error: "bad_request" }, 400);
  const question = readQuestion(message);
  if (!question) return json({ error: "bad_query" }, 400);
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
      let fresh;
      let shared = false;
      if (replayed) {
        fresh = { body: known.body, life: 0, targets: null, failure: known.failure, cacheable: false };
      } else {
        const resolved = await resolveUpstream(key, settings.resolver, forward, ctx);
        fresh = resolved.outcome;
        shared = resolved.shared;
      }
      failure = fresh.failure;
      if (!fresh.body) {
        body = servfail(message, question);
        ttl = 0;
        if (!replayed && !shared) console.error(JSON.stringify({ servfail: { name: question.name, type, failure, ms: Date.now() - started } }));
      } else if (!fresh.cacheable) {
        failure = `upstream_rcode_${rcodeOf(fresh.body)}`;
        extended = extendedRcode(fresh.body);
        options = edeOptions(fresh.body);
        const stripped = withoutOpt(fresh.body);
        body = stripped.length >= question.end ? adopt(stripped, message, question) : stripped;
        targets = cnameTargets(body);
        ttl = 0;
        if (!replayed && !shared) console.error(JSON.stringify({ servfail: { name: question.name, type, failure, ms: Date.now() - started } }));
      } else {
        ttl = fresh.life;
        targets = fresh.targets;
        body = fresh.body.length >= question.end ? adopt(fresh.body, message, question) : fresh.body;
      }
    }

    const cloaked = allowed ? null : cloakedByTargets(targets, active, rules);
    if (cloaked) {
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
    const key = `${token}|${question.name}|${action}`;
    const entry = { at: started, token, name: question.name, type, action, source: verdict.source, rule: verdict.rule };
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

const REPORT_WINDOW_MS = 60000;
const REPORT_LIMIT = 20;
let reportWindow = 0;
let reportCount = 0;

function logError(entry) {
  console.error(
    JSON.stringify({
      error: {
        kind: String(entry.kind || "error").slice(0, 20),
        message: String(entry.message || "").slice(0, 300),
        stack: String(entry.stack || "").slice(0, 1000) || null,
        route: String(entry.route || "").slice(0, 120) || null,
        agent: String(entry.agent || "").slice(0, 200) || null
      }
    })
  );
}

async function handleReport(request) {
  const now = Date.now();
  if (now - reportWindow > REPORT_WINDOW_MS) {
    reportWindow = now;
    reportCount = 0;
  }
  if (reportCount >= REPORT_LIMIT) return json({ ok: true });
  reportCount += 1;
  const payload = await request.json().catch(() => null);
  const message = payload && typeof payload.message === "string" ? payload.message.trim() : "";
  if (!message) return json({ ok: true });
  logError({ ...payload, message, agent: request.headers.get("user-agent") });
  return json({ ok: true });
}

async function handleState(request, env) {
  const [settingsRows, devices, sources] = await env.DB.batch([
    env.DB.prepare("SELECT enabled, resolver, log_enabled, paused_until FROM settings WHERE id = 1"),
    env.DB.prepare("SELECT token, name, created_at, last_seen_at FROM devices ORDER BY created_at"),
    env.DB.prepare("SELECT url, name FROM sources ORDER BY created_at, url")
  ]);
  return json({
    settings: formatSettings(settingsRows.results?.[0], env),
    list: { builtAt: meta.builtAt, compiled: meta.sources, sources: sources.results || [] },
    devices: devices.results || [],
    host: new URL(request.url).host
  });
}

async function handleSettings(request, env, ctx) {
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  const current = (await loadState(env, ctx)).settings;
  const now = Date.now();
  let enabled = payload.enabled === undefined ? current.enabled : Boolean(payload.enabled);
  let pausedUntil = current.pausedUntil > now ? current.pausedUntil : 0;
  if (payload.pauseMinutes !== undefined) {
    const minutes = Number(payload.pauseMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return json({ error: "invalid_pause" }, 400);
    enabled = true;
    pausedUntil = now + Math.min(MAX_PAUSE_MS, Math.round(minutes * 60000));
  } else if (payload.pausedUntil !== undefined) {
    const until = Math.round(Number(payload.pausedUntil));
    if (!Number.isFinite(until) || until < 0) return json({ error: "invalid_pause" }, 400);
    pausedUntil = until > now ? Math.min(until, now + MAX_PAUSE_MS) : 0;
  } else if (payload.enabled !== undefined) {
    pausedUntil = 0;
  }
  const logEnabled = payload.logEnabled === undefined ? current.logEnabled : Boolean(payload.logEnabled);
  const resolver = payload.resolver === undefined ? current.resolver : parseResolver(payload.resolver);
  if (!resolver) return json({ error: "invalid_resolver" }, 400);
  if (resolver !== current.resolver && !(await probe(resolver))) return json({ error: "resolver_unreachable" }, 400);

  await env.DB.prepare(
    "UPDATE settings SET enabled = ?1, resolver = ?2, log_enabled = ?3, paused_until = ?4 WHERE id = 1"
  )
    .bind(enabled ? 1 : 0, resolver, logEnabled ? 1 : 0, pausedUntil)
    .run();
  invalidate();
  return json({ ok: true, settings: (await loadState(env, ctx)).settings });
}

async function handleRules(request, env) {
  if (request.method === "GET") {
    const rows = await env.DB.prepare("SELECT host, action, created_at FROM rules ORDER BY created_at DESC").all();
    return json({ rules: rows.results || [] });
  }
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  const host = String(payload.host || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!HOST.test(host)) return json({ error: "invalid_host" }, 400);
  if (payload.action === "remove") {
    await env.DB.prepare("DELETE FROM rules WHERE host = ?1").bind(host).run();
  } else if (payload.action === "allow" || payload.action === "block") {
    await env.DB.prepare(
      "INSERT INTO rules (host, action, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(host) DO UPDATE SET action = excluded.action"
    )
      .bind(host, payload.action, Date.now())
      .run();
  } else {
    return json({ error: "invalid_action" }, 400);
  }
  invalidate();
  return json({ ok: true });
}

const listSources = (env) =>
  env.DB.prepare("SELECT url, name FROM sources ORDER BY created_at, url").all();

async function listHead(url) {
  const response = await fetch(url, { headers: { range: "bytes=0-4095", "user-agent": "adblock-list-builder" }, signal: AbortSignal.timeout(LIST_HEAD_TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return null;
  }
  let text = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (text.length >= 4096) break;
  }
  return { text, headers: response.headers };
}

function extractTitle(text) {
  const match = text.match(/^[!#]\s*Title:\s*(.+)$/m);
  const title = match ? match[1].trim() : "";
  return title.length > 0 && title.length <= 120 ? title : "";
}

async function refreshList(env, ctx, manual = false) {
  const built = new Map((meta.sources || []).map((source) => [source.url, source.version]));
  const stored = ((await listSources(env)).results || []).map((source) => source.url);
  if (stored.length !== built.size || stored.some((url) => !built.has(url))) {
    rebuild(env, ctx);
    return { updating: Boolean(env.DEPLOY_HOOK), failed: false };
  }
  const heads = await Promise.all(stored.map((url) => listHead(url).catch(() => null)));
  for (let index = 0; index < stored.length; index += 1) {
    const head = heads[index];
    const version = head && listVersion(head.text, head.headers);
    if ((version && version !== built.get(stored[index])) || (manual && head && !version)) {
      rebuild(env, ctx);
      return { updating: Boolean(env.DEPLOY_HOOK), failed: false };
    }
  }
  return { updating: false, failed: heads.some((head) => !head) };
}

function rebuild(env, ctx) {
  if (env.DEPLOY_HOOK) ctx.waitUntil(fetch(env.DEPLOY_HOOK, { method: "POST" }).then((response) => response.body?.cancel()).catch(() => {}));
}

async function handleSources(request, env, ctx) {
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  if (payload.action === "refresh") {
    const { updating, failed } = await refreshList(env, ctx, true);
    return json({ ok: true, updating, failed });
  }
  const url = String(payload.url || "").trim();
  if (payload.action === "remove") {
    await env.DB.prepare("DELETE FROM sources WHERE url = ?1").bind(url).run();
    rebuild(env, ctx);
    return json({ ok: true });
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return json({ error: "invalid_url" }, 400);
  }
  if (parsed.protocol !== "https:" || !isPublicHost(parsed.hostname)) return json({ error: "invalid_url" }, 400);
  const head = await listHead(parsed.toString()).catch(() => null);
  if (!head || !head.text.trim()) return json({ error: "source_unreachable" }, 400);
  if (/^\s*<(?:!doctype|html|head|body)\b/i.test(head.text)) return json({ error: "invalid_blocklist" }, 400);
  const typed = String(payload.name || "").trim();
  const name = typed || extractTitle(head.text);
  await env.DB.prepare(
    "INSERT INTO sources (url, name, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(url) DO UPDATE SET name = excluded.name"
  )
    .bind(parsed.toString(), name, Date.now())
    .run();
  rebuild(env, ctx);
  return json({ ok: true });
}

async function handleLog(request, env) {
  const db = env.DB.withSession ? env.DB.withSession("first-unconstrained") : env.DB;
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const query = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 253);
  const device = url.searchParams.get("device") || "";
  const clauses = ["at >= ?1"];
  const binds = [Date.now() - LOG_RETENTION_MS];
  if (action === "block" || action === "allow") {
    clauses.push(`action = ?${binds.length + 1}`);
    binds.push(action);
  }
  if (query) {
    clauses.push(`instr(name, ?${binds.length + 1}) > 0`);
    binds.push(query);
  }
  if (/^\d+$/.test(device)) {
    clauses.push(`token = (SELECT token FROM devices WHERE created_at = ?${binds.length + 1} LIMIT 1)`);
    binds.push(Number(device));
  }
  let hasBefore = false;
  for (const [param, operator] of [["after", ">"], ["before", "<"]]) {
    const id = Number(url.searchParams.get(param));
    if (Number.isSafeInteger(id) && id > 0) {
      if (param === "before") hasBefore = true;
      clauses.push(`id ${operator} ?${binds.length + 1}`);
      binds.push(id);
    }
  }
  const rowsQuery = db
    .prepare(`SELECT id, at, token, name, type, action, source, rule FROM queries WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ${LOG_LIMIT}`)
    .bind(...binds);
  let log;
  let latest;
  if (hasBefore) {
    log = (await rowsQuery.all()).results || [];
    latest = log[0]?.id || 0;
  } else {
    const [rows, maxRow] = await db.batch([rowsQuery, db.prepare("SELECT MAX(id) AS id FROM queries")]);
    log = rows.results || [];
    latest = Math.max(log[0]?.id || 0, maxRow.results?.[0]?.id || 0);
  }
  return json({ log, more: log.length === LOG_LIMIT, latest });
}

async function handleDevices(request, env, ctx) {
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  if (payload.action === "remove") {
    await env.DB.prepare("DELETE FROM devices WHERE token = ?1").bind(String(payload.token || "")).run();
    invalidate();
    rebuild(env, ctx);
    return json({ ok: true });
  }
  const name = String(payload.name || "").trim();
  if (!name) return json({ error: "invalid_name" }, 400);
  if (payload.action === "rename") {
    await env.DB.prepare("UPDATE devices SET name = ?1 WHERE token = ?2").bind(name, String(payload.token || "")).run();
    invalidate();
    return json({ ok: true });
  }
  const token = crypto.getRandomValues(new Uint8Array(6)).toHex();
  const last = await env.DB.prepare("SELECT MAX(created_at) AS at FROM devices").first("at");
  const createdAt = Math.max(Date.now(), (last ?? -1) + 1);
  await env.DB.prepare("INSERT INTO devices (token, name, created_at) VALUES (?1, ?2, ?3)")
    .bind(token, name, createdAt)
    .run();
  invalidate();
  rebuild(env, ctx);
  return json({ ok: true, token });
}

function mobileconfig(host, token, name) {
  const endpoint = `https://${host}/dns-query/${token}`;
  const identifier = `gr.adblock.${token.slice(0, 12)}`;
  const label = name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const id = () => crypto.randomUUID().toUpperCase();
  const configuration = id();
  const declarations = [
    { Type: "com.apple.activation.simple", Identifier: id(), ServerToken: id(), Payload: { StandardConfigurations: [configuration] } },
    {
      Type: "com.apple.configuration.network.dns-settings",
      Identifier: configuration,
      ServerToken: id(),
      Payload: {
        VisibleName: name,
        DNSSettings: { DNSProtocol: "HTTPS", ServerURL: endpoint },
        OnDemandRules: [
          { Action: "EvaluateConnection", ActionParameters: [{ DomainAction: "NeverConnect", Domains: ["captive.apple.com", "3gppnetwork.org"] }] },
          { Action: "Connect" }
        ]
      }
    }
  ];
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value)).toBase64();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>Declarations</key>
      <array>
${declarations.map((declaration) => `        <data>${encode(declaration)}</data>`).join("\n")}
      </array>
      <key>PayloadDescription</key>
      <string>Encrypted DNS for ${label}</string>
      <key>PayloadDisplayName</key>
      <string>${label}</string>
      <key>PayloadIdentifier</key>
      <string>${identifier}.declarations</string>
      <key>PayloadOrganization</key>
      <string>Adblock</string>
      <key>PayloadType</key>
      <string>com.apple.declarations</string>
      <key>PayloadUUID</key>
      <string>${id()}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Sends every DNS query from this device to ${host}, encrypted, on Wi-Fi and on mobile data.</string>
  <key>PayloadDisplayName</key>
  <string>Adblock (${label})</string>
  <key>PayloadIdentifier</key>
  <string>${identifier}</string>
  <key>PayloadOrganization</key>
  <string>Adblock</string>
  <key>PayloadScope</key>
  <string>System</string>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${id()}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

function profileDisposition(name) {
  const ascii = name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "adblock";
  if (!/\P{ASCII}/u.test(name)) return `attachment; filename="${ascii}.mobileconfig"`;
  const unicode = name.replace(/[^\p{L}\p{N}.-]+/gu, "-").replace(/^-+|-+$/g, "") || "adblock";
  return `attachment; filename="${ascii}.mobileconfig"; filename*=UTF-8''${encodeURIComponent(`${unicode}.mobileconfig`)}`;
}

async function handleProfile(env, url) {
  const id = url.searchParams.get("device") || "";
  const device = /^\d+$/.test(id) ? await env.DB.prepare("SELECT token, name FROM devices WHERE created_at = ?1 LIMIT 1").bind(Number(id)).first() : null;
  if (!device) return json({ error: "unknown_device" }, 404);
  return new Response(mobileconfig(url.host, device.token, device.name), {
    headers: {
      "content-type": "application/x-apple-aspen-config",
      "content-disposition": profileDisposition(device.name),
      "cache-control": "no-store",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff"
    }
  });
}

async function runScheduled(env, ctx, now) {
  await refreshList(env, ctx);
  await env.DB.prepare(
    "DELETE FROM queries WHERE id < COALESCE((SELECT id FROM queries WHERE at >= ?1 ORDER BY id LIMIT 1), (SELECT MAX(id) + 1 FROM queries))"
  )
    .bind(now - LOG_RETENTION_MS)
    .run();
}

const API = {
  "/api/state": { method: "GET", handler: handleState },
  "/api/settings": { method: "POST", handler: handleSettings },
  "/api/rules": { method: "ANY", handler: handleRules },
  "/api/log": { method: "GET", handler: handleLog },
  "/api/devices": { method: "POST", handler: handleDevices },
  "/api/sources": { method: "POST", handler: handleSources },
  "/api/report": { method: "POST", handler: handleReport }
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const dns = url.pathname.match(/^\/dns-query\/([0-9a-f]{8,64})$/);
    if (dns) {
      if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      try {
        return await handleDns(request, env, ctx, url, dns[1]);
      } catch (error) {
        console.error(JSON.stringify({ dns_failed: String(error && error.message).slice(0, 200) }));
        return json({ error: "dns_failed" }, 500);
      }
    }
    if (url.pathname === "/dns-query" || url.pathname.startsWith("/dns-query/")) return json({ error: "unknown_device" }, 403);

    if (url.pathname === "/api/signin") return Response.redirect(new URL("/", url));
    const route = Object.hasOwn(API, url.pathname) ? API[url.pathname] : null;
    if (route || url.pathname === "/profile.mobileconfig") {
      const site = request.headers.get("sec-fetch-site");
      if (request.method !== "GET" && site && site !== "same-origin") return json({ error: "cross_site" }, 403);
      const access = await checkAccess(request, url, env);
      if (access === "unavailable") return json({ error: "access_unavailable" }, 503);
      if (access !== "ok") return json({ error: "forbidden" }, 403);
      if (url.pathname === "/profile.mobileconfig") return handleProfile(env, url);
      if (route.method !== "ANY" && request.method !== route.method) {
        return json({ error: "method_not_allowed" }, 405);
      }
      try {
        return await route.handler(request, env, ctx);
      } catch (error) {
        console.error(JSON.stringify({ api_failed: url.pathname, error: String(error && error.message).slice(0, 200) }));
        return json({ error: "request_failed" }, 500);
      }
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);

    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runScheduled(env, ctx, controller.scheduledTime).catch((error) =>
        logError({
          kind: "cron",
          message: String(error && error.message ? error.message : error),
          stack: error && error.stack,
          route: "/cron"
        })
      )
    );
  }
};
