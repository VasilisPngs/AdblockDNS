import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decide, ancestors } from "../src/blocklist.js";

const listed = readFileSync(new URL("./fixtures/blocklist.txt", import.meta.url), "utf8").split("\n");
const set = new Set(listed);
const none = { allow: new Set(), block: new Set() };
const expected = (name) => [...ancestors(name)].find((host) => set.has(host)) ?? null;

test("walks from the full name up to the registrable parent, never the bare TLD", () => {
  assert.deepEqual([...ancestors("a.b.example.test")], ["a.b.example.test", "b.example.test", "example.test"]);
  assert.deepEqual([...ancestors("example.test")], ["example.test"]);
});

test("finds every listed host and its subdomains in the sorted list", () => {
  for (const host of listed) {
    assert.deepEqual(decide(host, none), { action: "block", rule: host, source: "list" });
    assert.deepEqual(decide(`deep.sub.${host}`, none), { action: "block", rule: host, source: "list" });
  }
});

test("agrees with a set lookup on names next to listed ones", () => {
  const probes = new Set();
  for (const host of listed) {
    const [first, ...rest] = host.split(".");
    probes.add(`${host}x`);
    probes.add(`x${host}`);
    probes.add(`${first.slice(0, -1)}.${rest.join(".")}`);
    probes.add(`${first}a.${rest.join(".")}`);
    probes.add(`${host}.other`);
  }
  probes.add("000.test");
  probes.add("zzzz.test");
  for (const name of probes) {
    const rule = expected(name);
    assert.deepEqual(decide(name, none), rule ? { action: "block", rule, source: "list" } : { action: "allow", rule: null, source: "none" }, name);
  }
});

test("blocks a listed subdomain without blocking its parent", () => {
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
