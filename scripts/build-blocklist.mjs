import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { listVersion } from "../src/listmeta.js";
import { parseList, collapse } from "./list-parser.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FETCH_TIMEOUT_MS = 60000;

function storedSources() {
  const output = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--remote", "--json", "--command", "SELECT url FROM sources ORDER BY created_at, url"],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120000 }
  );
  return JSON.parse(output)[0]?.results || [];
}

const sources = storedSources();
console.log(`sources: ${sources.length} from D1`);

const block = new Set();
const report = [];
for (const source of sources) {
  const response = await fetch(source.url, {
    headers: { "user-agent": "adblock-list-builder" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`${source.url} -> HTTP ${response.status}`);
  const text = await response.text();
  const { hosts, skipped } = parseList(text);
  for (const host of hosts) block.add(host);
  report.push({ url: source.url, version: listVersion(text.slice(0, 4096), response.headers), domains: hosts.size });
  console.log(`${source.url}: ${hosts.size} domains, ${skipped} skipped`);
}

const kept = collapse(block);
const blob = kept.join("\n");
writeFileSync(join(root, "src", "blocklist.txt"), blob);
writeFileSync(join(root, "src", "blocklist-meta.json"), `${JSON.stringify({ builtAt: new Date().toISOString(), sources: report }, null, 2)}\n`);
console.log(`merged: ${block.size} -> ${kept.length} after collapsing subdomains`);
console.log(`written: src/blocklist.txt (${(blob.length / 1048576).toFixed(2)} MB)`);
