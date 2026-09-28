import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const listFile = new URL("../src/blocklist.txt", import.meta.url);
const metaFile = new URL("../src/blocklist-meta.json", import.meta.url);
const built = existsSync(listFile) && existsSync(metaFile);
const DOMAIN = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/;

test("the compiled list is sorted, unique and made only of valid domains", { skip: !built && "list not built" }, () => {
  const text = readFileSync(listFile, "utf8");
  if (text === "") return;
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    assert.match(lines[index], DOMAIN, `line ${index + 1}`);
    if (index > 0) assert.ok(lines[index - 1] < lines[index], `line ${index + 1} is out of order`);
  }
});

test("every source in the build contributed domains", { skip: !built && "list not built" }, () => {
  const meta = JSON.parse(readFileSync(metaFile, "utf8"));
  const lines = readFileSync(listFile, "utf8").split("\n").filter(Boolean).length;
  assert.ok(Number.isFinite(Date.parse(meta.builtAt)));
  for (const source of meta.sources) {
    assert.match(source.url, /^https:\/\//);
    assert.ok(source.domains > 0, `${source.url} produced no domains`);
  }
  assert.equal(lines > 0, meta.sources.length > 0);
});
