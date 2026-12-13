import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decide, ancestors } from "../src/blocklist.js";
import { parseList, collapse } from "../scripts/list-parser.mjs";

const listed = readFileSync(new URL("./fixtures/blocklist.txt", import.meta.url), "utf8").split("\n");
const none = { allow: new Set(), block: new Set() };

test("walks from the full name up to the registrable parent, never the bare TLD", () => {
  assert.deepEqual([...ancestors("a.b.example.test")], ["a.b.example.test", "b.example.test", "example.test"]);
  assert.deepEqual([...ancestors("example.test")], ["example.test"]);
});

test("finds every listed host and its subdomains without blocking an unlisted parent", () => {
  for (const host of listed) {
    assert.deepEqual(decide(host, none), { action: "block", rule: host, source: "list" });
    assert.deepEqual(decide(`deep.sub.${host}`, none), { action: "block", rule: host, source: "list" });
  }
  assert.equal(decide("sub.parentless.test", none).action, "block");
  assert.equal(decide("parentless.test", none).action, "allow");
  assert.equal(decide("other.parentless.test", none).action, "allow");
});

test("lets the most specific custom rule win, allow beating block on the same name, and both beating the list", () => {
  const rules = {
    allow: new Set(["ads.example", "shared.test", "safe.blocked.test"]),
    block: new Set(["blocked.test", "shared.test"])
  };
  assert.deepEqual(decide("x.ads.example", rules), { action: "allow", rule: "ads.example", source: "allow" });
  assert.deepEqual(decide("shared.test", rules), { action: "allow", rule: "shared.test", source: "allow" });
  assert.deepEqual(decide("a.blocked.test", rules), { action: "block", rule: "blocked.test", source: "custom" });
  assert.deepEqual(decide("a.safe.blocked.test", rules), { action: "allow", rule: "safe.blocked.test", source: "allow" });
  assert.deepEqual(decide("tracker.test", rules), { action: "block", rule: "tracker.test", source: "list" });
});

test("parses exceptions, important modifiers, wildcards, inline comments and IDN hosts", () => {
  const idn = new URL("http://münchen.de").hostname;
  const parsed = parseList([
    "! Title: Sample",
    "||ads.example^",
    "||forced.example^$important",
    "@@||safe.ads.example^",
    "@@||forced.example^$important",
    "*.wild.example ! inline comment",
    "0.0.0.0 hosts.example # inline comment\r",
    "||münchen.de^",
    "0.0.0.0 0.0.0.0",
    "||partial.example^$dnstype=HTTPS",
    "example.com##.banner"
  ].join("\n"));
  assert.deepEqual([...parsed.hosts].sort(), ["ads.example", "forced.example", "hosts.example", "wild.example", idn].sort());
  assert.deepEqual([...parsed.allow].sort(), ["forced.example", "safe.ads.example"]);
  assert.deepEqual([...parsed.important], ["forced.example"]);
  assert.deepEqual([...parsed.importantAllow], ["forced.example"]);
  assert.equal(parsed.skipped, 3);
  assert.deepEqual(
    collapse(new Set(["ads.example", "sub.ads.example", "evil.safe.ads.example"]), new Set(["safe.ads.example"])),
    ["ads.example", "evil.safe.ads.example"]
  );
});
