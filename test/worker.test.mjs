import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import worker from "../src/index.js";
import { resolve } from "../src/upstream.js";
import { TYPE, RESOLVER, query, answer, environment, network, resolver, ask, api } from "./helpers.mjs";

const env = environment();
const A = (data, ttl = 300, name) => ({ type: TYPE.A, data, ttl, ...(name ? { name } : {}) });
const serve = (zone) => {
  const upstream = resolver(zone);
  network([[RESOLVER, upstream.handle]]);
  return upstream.handled;
};

test("answers listed names locally and forwards unlisted names once from cache", async () => {
  const handled = serve({ "www.site.test|1": { answers: [A("192.0.2.10", 30)] } });
  const blocked = await ask(worker, env, query("X.Ads.Example", TYPE.A, { id: 0xabcd }));
  assert.equal(blocked.dns.id, 0xabcd);
  assert.equal(blocked.dns.answers[0].data, "0.0.0.0");
  assert.equal(handled.length, 0);

  const first = await ask(worker, env, query("www.site.test", TYPE.A, { id: 0x1111 }));
  assert.equal(first.dns.answers[0].data, "192.0.2.10");
  const second = await ask(worker, env, query("WWW.site.test", TYPE.A, { id: 0x2222 }));
  assert.equal(handled.length, 1);
  assert.equal(second.dns.answers[0].data, "192.0.2.10");
});

test("blocks CNAME cloaking and lets an allow rule bypass the check", async () => {
  const handled = serve({
    "shop.site.test|1": { answers: [{ type: TYPE.CNAME, data: "edge.cdn-tracker.example" }, A("192.0.2.5", 300, "edge.cdn-tracker.example")] },
    "trusted.site.test|1": { answers: [{ type: TYPE.CNAME, data: "edge.cdn-tracker.example" }, A("192.0.2.5", 300, "edge.cdn-tracker.example")] }
  });
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual((await ask(worker, env, query("shop.site.test"))).dns.answers.map((record) => record.data), ["0.0.0.0"]);
  }
  assert.equal(handled.length, 1);

  await api(worker, env, "/api/rules", { method: "POST", body: { host: "trusted.site.test", action: "allow" } });
  assert.deepEqual((await ask(worker, env, query("trusted.site.test"))).dns.answers.map((record) => record.data), ["edge.cdn-tracker.example", "192.0.2.5"]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "trusted.site.test", action: "remove" } });
});

test("enforces POST on /api/rules and refreshes created_at when updating an existing rule", async () => {
  assert.equal((await api(worker, env, "/api/rules", { method: "PUT", body: { host: "order.test", action: "block" } })).status, 405);
  assert.equal((await api(worker, env, "/api/rules", { method: "DELETE" })).status, 405);

  await api(worker, env, "/api/rules", { method: "POST", body: { host: "older.test", action: "block" } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "newer.test", action: "block" } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "older.test", action: "allow" } });

  const listed = await api(worker, env, "/api/rules");
  assert.deepEqual(
    listed.json.rules.slice(0, 2).map(({ host, action }) => ({ host, action })),
    [{ host: "older.test", action: "allow" }, { host: "newer.test", action: "block" }]
  );
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "older.test", action: "remove" } });
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "newer.test", action: "remove" } });
});

test("resolves concurrent cache-miss queries independently and caches the result", async () => {
  const handled = serve({
    "burst.site.test|1": async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { answers: [A("192.0.2.40", 120)] };
    }
  });
  const [first, second] = await Promise.all([
    ask(worker, env, query("burst.site.test", TYPE.A, { id: 0x3333 })),
    ask(worker, env, query("BURST.site.test", TYPE.A, { id: 0x4444 }))
  ]);
  assert.equal(handled.length, 2);
  assert.equal(first.dns.id, 0x3333);
  assert.equal(second.dns.id, 0x4444);
  assert.equal(first.dns.answers[0].data, "192.0.2.40");
  assert.equal(second.dns.answers[0].data, "192.0.2.40");
  const third = await ask(worker, env, query("burst.site.test", TYPE.A, { id: 0x5555 }));
  assert.equal(handled.length, 2);
  assert.equal(third.dns.answers[0].data, "192.0.2.40");
});

test("only known devices resolve", async () => {
  serve({ "device.site.test|1": { answers: [A("192.0.2.30")] } });
  assert.equal((await ask(worker, env, query("device.site.test"), { token: "ffffffff" })).response.status, 403);
  for (const path of ["/dns-query", "/dns-query/", "/dns-query/NOTHEX123"]) {
    assert.equal((await worker.fetch(new Request(`https://adblock.example${path}`, { method: "POST", body: query("a.test") }), env, {})).status, 403);
  }
  const created = await api(worker, env, "/api/devices", { method: "POST", body: { name: "Laptop" } });
  assert.equal((await ask(worker, env, query("device.site.test"), { token: created.json.token })).dns.answers[0].data, "192.0.2.30");
  await api(worker, env, "/api/devices", { method: "POST", body: { action: "remove", token: created.json.token } });
  assert.equal((await ask(worker, env, query("device.site.test"), { token: created.json.token })).response.status, 403);
});

test("refuses changes sent from another site but still answers reads", async () => {
  const site = { "sec-fetch-site": "cross-site" };
  assert.equal((await api(worker, env, "/api/settings", { method: "POST", body: { enabled: false }, headers: site })).status, 403);
  assert.equal((await api(worker, env, "/api/rules", { method: "POST", body: { host: "example.com", action: "allow" }, headers: site })).status, 403);
  assert.equal((await api(worker, env, "/api/state", { headers: site })).status, 200);
});

test("validates redirect targets before following DoH and blocklist redirects", async () => {
  const calls = network([
    ["https://redirect.example/private", () => new Response(null, { status: 307, headers: { location: "https://127.0.0.1/dns-query" } })],
    ["https://redirect.example/downgrade", () => new Response(null, { status: 302, headers: { location: "https://cloudflare-dns.com/dns-query" } })],
    ["https://redirect.example/public", () => new Response(null, { status: 307, headers: { location: RESOLVER } })],
    [RESOLVER, resolver({ "redirected.test|1": { answers: [A("192.0.2.77", 60)] } }).handle],
    ["https://lists.example/private.txt", () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } })]
  ]);
  const msg = query("redirected.test");
  assert.equal((await resolve("https://redirect.example/private", msg)).failure, "upstream_redirect");
  assert.equal((await resolve("https://redirect.example/downgrade", msg)).failure, "upstream_redirect");
  assert.equal((await resolve("https://redirect.example/public", msg)).failure, null);
  const badSource = await api(worker, env, "/api/sources", { method: "POST", body: { url: "https://lists.example/private.txt" } });
  assert.equal(badSource.status, 400);
  assert.equal(badSource.json.error, "source_unreachable");
  assert.ok(!calls.some((req) => req.url.includes("127.0.0.1") || req.url.includes("169.254.169.254")));
});

test("logs truncated answers and extended RCODEs accurately", async (t) => {
  const logged = [];
  t.mock.method(console, "error", (line) => logged.push(JSON.parse(line)));
  serve({
    "tc.site.test|1": (message) => {
      const bytes = answer(message, { answers: [A("192.0.2.88", 60)] });
      bytes[2] |= 0x02;
      return new Response(bytes, { headers: { "content-type": "application/dns-message" } });
    },
    "ext.site.test|1": (message) => {
      const bytes = answer(message, { rcode: 0 });
      const optStart = bytes.length - 11;
      bytes[optStart + 5] = 1;
      return new Response(bytes, { headers: { "content-type": "application/dns-message" } });
    }
  });
  await ask(worker, env, query("tc.site.test"));
  await ask(worker, env, query("ext.site.test", TYPE.A, { edns: true }));
  assert.deepEqual(
    logged.map((entry) => entry.servfail?.failure),
    ["upstream_truncated", "upstream_rcode_16"]
  );
});

test("every route the worker serves runs before the static dashboard", () => {
  const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.deepEqual(config.assets.run_worker_first.toSorted(), ["/api/*", "/dns-query", "/dns-query/*", "/profile.mobileconfig"]);
  assert.equal(config.assets.directory, "./public");
});

test("the service worker shell lists every app file exactly once", () => {
  const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const shell = [...sw.matchAll(/^\s+"(\/[^"]+)",?$/gm)].map((match) => match[1]);
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const modules = [...html.matchAll(/(?:href|src)="(\/app\/[^"]+\.js)"/g)].map((match) => match[1]);
  assert.equal(new Set(shell).size, shell.length);
  for (const module of modules) assert.ok(shell.includes(module), module);
  for (const path of shell) assert.doesNotThrow(() => readFileSync(new URL(`../public${path === "/" ? "/index.html" : path}`, import.meta.url)), path);
});

test("the Content-Security-Policy allows the page's own inline scripts and no others", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const policy = readFileSync(new URL("../public/_headers", import.meta.url), "utf8").match(/Content-Security-Policy: (.+)/)[1];
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`);
  assert.equal(
    policy,
    `default-src 'self'; script-src 'self' ${hashes.join(" ")}; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; trusted-types sw; require-trusted-types-for 'script'`
  );
});
