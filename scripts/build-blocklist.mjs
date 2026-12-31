import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { listVersion } from "../src/listmeta.js";
import { isPublicHost } from "../src/upstream.js";
import { parseList, collapse } from "./list-parser.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FETCH_TIMEOUT_MS = 60000;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

function stored(queries) {
  const output = execFileSync(join(root, "node_modules", ".bin", "wrangler"), ["d1", "execute", "DB", "--remote", "--json", "--command", queries.join("; ")], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 120000
  });
  return JSON.parse(output).map((entry) => entry?.results || []);
}

const [sources, [settings], rules, devices] = stored([
  "SELECT url FROM sources ORDER BY created_at, url",
  "SELECT enabled, resolver, log_enabled FROM settings WHERE id = 1",
  "SELECT host, action FROM rules",
  "SELECT token FROM devices"
]);
console.log(`sources: ${sources.length} from D1`);
writeFileSync(
  join(root, "src", "state-snapshot.json"),
  `${JSON.stringify({
    enabled: settings ? Boolean(settings.enabled) : true,
    resolver: settings?.resolver || null,
    logEnabled: settings ? Boolean(settings.log_enabled) : false,
    allow: rules.filter((rule) => rule.action === "allow").map((rule) => rule.host),
    block: rules.filter((rule) => rule.action === "block").map((rule) => rule.host),
    tokens: devices.map((device) => device.token)
  })}\n`
);
console.log(`snapshot: ${rules.length} rules, ${devices.length} devices`);

function hasParent(host, set) {
  let parent = host;
  let dot = parent.indexOf(".");
  while (dot !== -1) {
    parent = parent.slice(dot + 1);
    if (!parent.includes(".")) return false;
    if (set.has(parent)) return true;
    dot = parent.indexOf(".");
  }
  return false;
}

async function fetchList(url) {
  let current = url;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:" || !isPublicHost(parsed.hostname)) throw new Error(`${url} -> disallowed host`);
    const response = await fetch(parsed.toString(), {
      headers: { "user-agent": "adblock-list-builder" },
      redirect: "manual",
      signal
    });
    if (!REDIRECT_STATUS.has(response.status)) {
      if (response.url) {
        const final = new URL(response.url);
        if (final.protocol !== "https:" || !isPublicHost(final.hostname)) {
          await response.body?.cancel();
          throw new Error(`${url} -> disallowed host`);
        }
      }
      return response;
    }
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location || hop === MAX_REDIRECTS) throw new Error(`${url} -> invalid redirect`);
    current = new URL(location, parsed).toString();
  }
  throw new Error(`${url} -> too many redirects`);
}

const block = new Set();
const allow = new Set();
const important = new Set();
const importantAllow = new Set();
const report = [];
for (const source of sources) {
  const response = await fetchList(source.url);
  if (!response.ok) throw new Error(`${source.url} -> HTTP ${response.status}`);
  const text = await response.text();
  const parsed = parseList(text);
  for (const host of parsed.hosts) block.add(host);
  for (const host of parsed.allow) allow.add(host);
  for (const host of parsed.important) important.add(host);
  for (const host of parsed.importantAllow) importantAllow.add(host);
  report.push({ url: source.url, version: listVersion(text.slice(0, 4096), response.headers), domains: parsed.hosts.size });
  console.log(`${source.url}: ${parsed.hosts.size} domains, ${parsed.allow.size} exceptions, ${parsed.skipped} skipped`);
}

for (const host of important) if (!importantAllow.has(host)) allow.delete(host);
for (const host of importantAllow) allow.add(host);
for (const host of allow) block.delete(host);

const kept = collapse(block, allow);
const keptSet = new Set(kept);
const activeExceptions = new Set();
for (const host of allow) {
  if (hasParent(host, keptSet)) activeExceptions.add(host);
}
const exceptions = collapse(activeExceptions, keptSet);
const blob = kept.join("\n");
writeFileSync(join(root, "src", "blocklist.txt"), blob);
const metadata = { builtAt: new Date().toISOString(), sources: report };
if (exceptions.length > 0) metadata.exceptions = exceptions;
writeFileSync(join(root, "src", "blocklist-meta.json"), `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`merged: ${block.size} -> ${kept.length} after collapsing subdomains${exceptions.length ? `, ${exceptions.length} active exceptions` : ""}`);
console.log(`written: src/blocklist.txt (${(blob.length / 1048576).toFixed(2)} MB)`);
