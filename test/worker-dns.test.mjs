import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TYPE, RESOLVER, TOKEN, query, environment, network, resolver, dnsReply, ask, api } from "./helpers.mjs";

const env = environment();
const A = (data, ttl = 300, name) => ({ type: TYPE.A, data, ttl, ...(name ? { name } : {}) });
const serve = (zone) => {
  const upstream = resolver(zone);
  const calls = network([[RESOLVER, upstream.handle]]);
  return { handled: upstream.handled, calls };
};
const rowsFor = (name) => env.DB.sqlite.prepare("SELECT action, source, rule FROM queries WHERE name = ?1").all(name).map((row) => ({ ...row }));

test("answers listed names locally with a 60 second block and keeps the client's letter case", async () => {
  const { handled } = serve({});
  const a = await ask(worker, env, query("X.Ads.Example", TYPE.A, { id: 0xabcd }));
  assert.equal(a.dns.id, 0xabcd);
  assert.equal(a.dns.question.name, "X.Ads.Example");
  assert.deepEqual(a.dns.answers.map((record) => [record.data, record.ttl]), [["0.0.0.0", 60]]);
  assert.equal(a.response.headers.get("cache-control"), "max-age=60");
  const aaaa = await ask(worker, env, query("ads.example", TYPE.AAAA));
  assert.deepEqual(aaaa.dns.answers[0].data, new Array(16).fill(0));
  const https = await ask(worker, env, query("ads.example", TYPE.HTTPS));
  assert.deepEqual([https.dns.rcode, https.dns.answers.length, https.dns.authority[0].type], [0, 0, TYPE.SOA]);
  assert.equal(handled.length, 0);
});

test("forwards other names to the resolver once and serves repeats from cache with TTL floor 60", async () => {
  const { handled, calls } = serve({ "www.site.test|1": { answers: [A("192.0.2.10", 30)] } });
  const first = await ask(worker, env, query("www.site.test", TYPE.A, { id: 0x1111 }));
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.get("content-type"), "application/dns-message");
  assert.equal(handled[0].opt.udp, 1232);
  assert.equal(first.dns.id, 0x1111);
  assert.deepEqual(first.dns.answers.map((record) => [record.data, record.ttl]), [["192.0.2.10", 60]]);
  assert.equal(first.response.headers.get("cache-control"), "max-age=60");
  const second = await ask(worker, env, query("WWW.site.test", TYPE.A, { id: 0x2222 }));
  assert.equal(handled.length, 1);
  assert.equal(second.dns.id, 0x2222);
  assert.equal(second.dns.question.name, "WWW.site.test");
  assert.equal(second.dns.answers[0].data, "192.0.2.10");
  assert.ok(second.dns.answers[0].ttl <= 60);
});

test("keeps DNSSEC-OK and checking-disabled answers apart but shares one entry between plain and EDNS clients", async () => {
  const { handled } = serve({ "keys.site.test|1": { answers: [A("192.0.2.11")] } });
  const withDo = await ask(worker, env, query("keys.site.test", TYPE.A, { edns: true, dnssecOk: true }));
  assert.equal(withDo.dns.opt.dnssecOk, true);
  const edns = await ask(worker, env, query("keys.site.test", TYPE.A, { edns: true }));
  assert.equal(handled.length, 2);
  assert.equal(edns.dns.counts[3], 1);
  const plain = await ask(worker, env, query("keys.site.test"));
  assert.equal(handled.length, 2);
  assert.equal(plain.dns.opt, null);
  assert.equal(plain.dns.counts[3], 0);
  await ask(worker, env, query("keys.site.test", TYPE.A, { checkingDisabled: true }));
  assert.equal(handled.length, 3);
  const padded = await ask(worker, env, query("keys.site.test", TYPE.A, { edns: true, padding: true }));
  assert.equal(padded.body.length % 468, 0);
});

test("answers unsupported EDNS versions with BADVERS without asking upstream", async () => {
  const { handled } = serve({});
  const reply = await ask(worker, env, query("version.site.test", TYPE.A, { edns: true, version: 1 }));
  assert.equal(reply.dns.opt.extended, 1);
  assert.equal(reply.dns.answers.length, 0);
  assert.equal(handled.length, 0);
});

test("caches NXDOMAIN for the SOA minimum", async () => {
  const { handled } = serve({});
  const first = await ask(worker, env, query("missing.site.test"));
  assert.equal(first.dns.rcode, 3);
  assert.equal(first.response.headers.get("cache-control"), "max-age=120");
  const second = await ask(worker, env, query("missing.site.test"));
  assert.equal(second.dns.rcode, 3);
  assert.equal(handled.length, 1);
});

const failures = (t) => {
  const error = t.mock.method(console, "error", () => {});
  return () => error.mock.calls.map((call) => JSON.parse(call.arguments[0]).servfail).map(({ name, failure }) => `${name} ${failure}`);
};

test("keeps each upstream failure for one second, as RFC 9520 asks, and passes the upstream error through", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - 3600000 });
  const logged = failures(t);
  let refused = 0;
  const { handled } = serve({
    "down.site.test": () => new Response("busy", { status: 503 }),
    "wrong.site.test": (message) => dnsReply(message, { id: 1, answers: [A("192.0.2.66")] }),
    "broken.site.test": (message) => dnsReply(message, { rcode: 2, ede: 22 }),
    "refused.site.test": (message) => {
      refused += 1;
      return dnsReply(message, { rcode: 5 });
    }
  });
  for (const id of [0x1111, 0x2222]) {
    const down = await ask(worker, env, query("down.site.test", TYPE.A, { id }));
    assert.equal(down.dns.rcode, 2);
    assert.equal(down.dns.id, id);
    assert.equal(down.response.headers.get("cache-control"), "no-store");
  }
  assert.equal(handled.filter((item) => item.question.name === "down.site.test").length, 1);
  assert.equal((await ask(worker, env, query("wrong.site.test"))).dns.rcode, 2);
  for (let round = 0; round < 2; round += 1) {
    const broken = await ask(worker, env, query("broken.site.test", TYPE.A, { edns: true }));
    assert.equal(broken.dns.rcode, 2);
    assert.ok(broken.dns.opt.options.some((option) => option.code === 15));
  }
  await ask(worker, env, query("refused.site.test"));
  assert.equal((await ask(worker, env, query("refused.site.test"))).dns.rcode, 5);
  assert.equal(refused, 1);
  t.mock.timers.tick(1000);
  assert.equal((await ask(worker, env, query("down.site.test"))).dns.rcode, 2);
  assert.equal((await ask(worker, env, query("refused.site.test"))).dns.rcode, 5);
  assert.equal(handled.filter((item) => item.question.name === "down.site.test").length, 2);
  assert.equal(refused, 2);
  assert.deepEqual(logged(), [
    "down.site.test upstream_http_503",
    "wrong.site.test upstream_mismatch",
    "broken.site.test upstream_rcode_2",
    "refused.site.test upstream_rcode_5",
    "down.site.test upstream_http_503",
    "refused.site.test upstream_rcode_5"
  ]);
});

test("returns SERVFAIL when the resolver cannot be reached", async (t) => {
  const logged = failures(t);
  globalThis.fetch = async () => {
    throw new TypeError("network down");
  };
  const reply = await ask(worker, env, query("offline.site.test"));
  assert.equal(reply.dns.rcode, 2);
  assert.deepEqual(logged(), ["offline.site.test network down"]);
  assert.deepEqual(rowsFor("offline.site.test"), []);
});

test("blocks answers that hide a listed host behind a CNAME, also when served from cache", async () => {
  const { handled } = serve({
    "shop.site.test|1": { answers: [{ type: TYPE.CNAME, data: "edge.cdn-tracker.example" }, A("192.0.2.5", 300, "edge.cdn-tracker.example")] }
  });
  for (let round = 0; round < 2; round += 1) {
    const reply = await ask(worker, env, query("shop.site.test"));
    assert.deepEqual(reply.dns.answers.map((record) => record.data), ["0.0.0.0"]);
    assert.equal(reply.response.headers.get("cache-control"), "max-age=60");
  }
  assert.equal(handled.length, 1);
  assert.deepEqual(rowsFor("shop.site.test"), [{ action: "block", source: "cname", rule: "cdn-tracker.example" }]);
});

test("an allow rule on the name skips the CNAME check", async () => {
  serve({ "trusted.site.test|1": { answers: [{ type: TYPE.CNAME, data: "edge.cdn-tracker.example" }, A("192.0.2.5", 300, "edge.cdn-tracker.example")] } });
  assert.equal((await api(worker, env, "/api/rules", { method: "POST", body: { host: "trusted.site.test", action: "allow" } })).status, 200);
  const reply = await ask(worker, env, query("trusted.site.test"));
  assert.deepEqual(reply.dns.answers.map((record) => record.data), ["edge.cdn-tracker.example", "192.0.2.5"]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "trusted.site.test", action: "remove" } });
});

test("custom rules take effect at once and removing them restores resolution", async () => {
  const { handled } = serve({ "a.blockme.site.test|1": { answers: [A("192.0.2.20")] } });
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "blockme.site.test", action: "block" } });
  assert.equal((await ask(worker, env, query("a.blockme.site.test"))).dns.answers[0].data, "0.0.0.0");
  assert.deepEqual(rowsFor("a.blockme.site.test"), [{ action: "block", source: "custom", rule: "blockme.site.test" }]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "blockme.site.test", action: "remove" } });
  assert.equal((await ask(worker, env, query("a.blockme.site.test"))).dns.answers[0].data, "192.0.2.20");
  assert.equal(handled.length, 1);
});

test("turning protection off forwards listed names and turning it on blocks them again", async () => {
  const { handled } = serve({ "tracker.test|1": { answers: [A("192.0.2.7")] } });
  await api(worker, env, "/api/settings", { method: "POST", body: { enabled: false } });
  assert.equal((await ask(worker, env, query("tracker.test"))).dns.answers[0].data, "192.0.2.7");
  await api(worker, env, "/api/settings", { method: "POST", body: { enabled: true } });
  assert.equal((await ask(worker, env, query("tracker.test"))).dns.answers[0].data, "0.0.0.0");
  assert.equal(handled.length, 1);
});

test("only known devices resolve", async () => {
  serve({ "device.site.test|1": { answers: [A("192.0.2.30")] } });
  assert.equal((await ask(worker, env, query("device.site.test"), { token: "ffffffff" })).response.status, 403);
  for (const path of ["/dns-query", "/dns-query/", "/dns-query/NOTHEX123"]) {
    assert.equal((await worker.fetch(new Request(`https://adblock.example${path}`, { method: "POST", body: query("a.test") }), env, {})).status, 403);
  }
  const created = await api(worker, env, "/api/devices", { method: "POST", body: { name: "Laptop" } });
  assert.match(created.json.token, /^[0-9a-f]{12}$/);
  assert.equal((await ask(worker, env, query("device.site.test"), { token: created.json.token })).dns.answers[0].data, "192.0.2.30");
  await api(worker, env, "/api/devices", { method: "POST", body: { action: "remove", token: created.json.token } });
  assert.equal((await ask(worker, env, query("device.site.test"), { token: created.json.token })).response.status, 403);
});

test("accepts GET with a dns parameter and rejects malformed requests", async () => {
  serve({});
  assert.equal((await ask(worker, env, query("ads.example"), { method: "GET" })).dns.answers[0].data, "0.0.0.0");
  const url = `https://adblock.example/dns-query/${TOKEN}`;
  const send = async (init, target = url) => worker.fetch(new Request(target, init), env, { waitUntil() {} });
  assert.equal((await send({ method: "GET" })).status, 400);
  assert.equal((await send({ method: "GET" }, `${url}?dns=%%%`)).status, 400);
  assert.equal((await send({ method: "POST", body: new Uint8Array(0) })).status, 400);
  assert.equal((await send({ method: "POST", body: new Uint8Array(4097) })).status, 400);
  assert.equal((await send({ method: "POST", body: query("a.test", TYPE.A, { questions: 2 }) })).status, 400);
  assert.equal((await send({ method: "PUT", body: query("a.test") })).status, 405);
});

test("logs each name once per hour and nothing while logging is off", async () => {
  serve({ "logme.site.test|1": { answers: [A("192.0.2.40")] }, "quiet.site.test|1": { answers: [A("192.0.2.41")] } });
  await ask(worker, env, query("logme.site.test"));
  await ask(worker, env, query("logme.site.test"));
  assert.deepEqual(rowsFor("logme.site.test"), [{ action: "allow", source: "none", rule: null }]);
  await api(worker, env, "/api/settings", { method: "POST", body: { logEnabled: false } });
  await ask(worker, env, query("quiet.site.test"));
  assert.deepEqual(rowsFor("quiet.site.test"), []);
  await api(worker, env, "/api/settings", { method: "POST", body: { logEnabled: true } });
});
