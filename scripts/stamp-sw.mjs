import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const PUBLIC = new URL("../public/", import.meta.url);
const SW_URL = new URL("sw.js", PUBLIC);
const VERSION_LINE = /^const VERSION = "[^"]*";/m;

const sw = readFileSync(SW_URL, "utf8");
if (!VERSION_LINE.test(sw)) throw new Error("Missing VERSION in public/sw.js");

const block = sw.match(/const SHELL = \[([\s\S]*?)\];/);
const shell = block ? [...block[1].matchAll(/"(\/[^"]*)"/g)].map((match) => match[1]) : [];
if (shell.length === 0) throw new Error("Empty SHELL in public/sw.js");

const hash = createHash("sha256");
hash.update("sw.js\0");
hash.update(sw.replace(VERSION_LINE, 'const VERSION = "";'));

for (const entry of [...shell, "/_headers"]) {
  const rel = entry === "/" ? "index.html" : entry.slice(1);
  hash.update(`${rel}\0`);
  hash.update(readFileSync(new URL(rel, PUBLIC)));
}

const version = hash.digest("hex").slice(0, 12);
writeFileSync(SW_URL, sw.replace(VERSION_LINE, `const VERSION = "${version}";`));
