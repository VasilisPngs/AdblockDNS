import { isPublicHost, parseResolver, probe } from "./upstream.js";
import { HOST, listVersion } from "./listmeta.js";
import meta from "./blocklist-meta.json";
import { LOG_RETENTION_MS, formatSettings, invalidate, json, loadState } from "./doh.js";

const LOG_LIMIT = 200;
const MAX_PAUSE_MS = 24 * 3600000;
const LIST_HEAD_TIMEOUT_MS = 5000;
const REPORT_WINDOW_MS = 60000;
const REPORT_LIMIT = 20;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

let reportWindow = 0;
let reportCount = 0;

export function logError(entry) {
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

export async function handleReport(request) {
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

export async function handleState(request, env) {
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

export async function handleSettings(request, env) {
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  const current = (await loadState(env)).settings;
  const now = Date.now();
  let enabled = payload.enabled === undefined ? current.enabled : Boolean(payload.enabled);
  let pausedUntil = current.pausedUntil > now ? current.pausedUntil : 0;
  if (payload.pauseMinutes !== undefined) {
    const minutes = Number(payload.pauseMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return json({ error: "invalid_pause" }, 400);
    enabled = true;
    pausedUntil = now + Math.min(MAX_PAUSE_MS, Math.round(minutes * 60000));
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
  return json({ ok: true, settings: (await loadState(env)).settings });
}

export async function handleRules(request, env) {
  if (request.method === "GET") {
    const rows = await env.DB.prepare("SELECT host, action, created_at FROM rules ORDER BY created_at DESC").all();
    return json({ rules: rows.results || [] });
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const payload = await request.json().catch(() => null);
  if (!payload) return json({ error: "invalid_json" }, 400);
  const host = String(payload.host || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!HOST.test(host)) return json({ error: "invalid_host" }, 400);
  if (payload.action === "remove") {
    await env.DB.prepare("DELETE FROM rules WHERE host = ?1").bind(host).run();
  } else if (payload.action === "allow" || payload.action === "block") {
    await env.DB.prepare(
      "INSERT INTO rules (host, action, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(host) DO UPDATE SET action = excluded.action, created_at = excluded.created_at"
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
  let current = url;
  const signal = AbortSignal.timeout(LIST_HEAD_TIMEOUT_MS);
  let response = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed = null;
    try {
      parsed = new URL(current);
    } catch {}
    if (!parsed || parsed.protocol !== "https:" || !isPublicHost(parsed.hostname)) return null;
    response = await fetch(parsed.toString(), { headers: { range: "bytes=0-4095", "user-agent": "adblock-list-builder" }, redirect: "manual", signal });
    if (!REDIRECT_STATUS.has(response.status)) break;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location || hop === MAX_REDIRECTS) return null;
    try {
      current = new URL(location, parsed).toString();
    } catch {
      return null;
    }
  }
  if (response.url) {
    let final = null;
    try {
      final = new URL(response.url);
    } catch {}
    if (!final || final.protocol !== "https:" || !isPublicHost(final.hostname)) {
      await response.body?.cancel();
      return null;
    }
  }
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

function rebuild(env, ctx) {
  if (env.DEPLOY_HOOK) ctx.waitUntil(fetch(env.DEPLOY_HOOK, { method: "POST" }).then((response) => response.body?.cancel()).catch(() => {}));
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

export async function handleSources(request, env, ctx) {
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

export async function handleLog(request, env) {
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

export async function handleDevices(request, env, ctx) {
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

export async function handleProfile(env, url) {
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

export async function runScheduled(env, ctx, now) {
  await refreshList(env, ctx);
  await env.DB.prepare(
    "DELETE FROM queries WHERE id < COALESCE((SELECT id FROM queries WHERE at >= ?1 ORDER BY id LIMIT 1), (SELECT MAX(id) + 1 FROM queries))"
  )
    .bind(now - LOG_RETENTION_MS)
    .run();
}
