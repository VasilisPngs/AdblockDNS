import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import worker from "../src/index.js";
import { TYPE, RESOLVER, TOKEN, query, environment, network, resolver, dnsReply, ask, api } from "./helpers.mjs";

const HOOK = "https://hooks.example/build";
const env = environment({ DEPLOY_HOOK: HOOK });
const post = (path, body) => api(worker, env, path, { method: "POST", body });
const rows = (sql, ...params) => env.DB.sqlite.prepare(sql).all(...params).map((row) => ({ ...row }));

test("reports settings, the compiled list, sources and devices", async () => {
  const { json } = await api(worker, env, "/api/state");
  assert.deepEqual(json.settings, { enabled: true, resolver: RESOLVER, logEnabled: true, deployHookSet: true });
  assert.equal(json.list.builtAt, "2026-01-01T00:00:00.000Z");
  assert.equal(json.list.compiled[0].domains, 510);
  assert.deepEqual(json.list.sources.map((source) => source.url), ["https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/pro.mini.txt"]);
  assert.deepEqual(json.devices.map((device) => device.token), [TOKEN]);
  assert.equal(json.host, "localhost");
});

test("validates and normalizes custom rules", async () => {
  for (const host of ["", "localhost", "a..test", "-a.test", "a-.test", "*.a.test", "http://a.test", "a.test/x", "a test.test"]) {
    assert.equal((await post("/api/rules", { host, action: "block" })).json.error, "invalid_host", host);
  }
  assert.equal((await post("/api/rules", { host: "a.test", action: "nope" })).json.error, "invalid_action");
  assert.equal((await api(worker, env, "/api/rules", { method: "POST", body: undefined })).status, 400);
  assert.equal((await post("/api/rules", { host: " ..Mixed.Case.Test.. ", action: "block" })).status, 200);
  await post("/api/rules", { host: "mixed.case.test", action: "allow" });
  assert.deepEqual((await api(worker, env, "/api/rules")).json.rules.map(({ host, action }) => ({ host, action })), [{ host: "mixed.case.test", action: "allow" }]);
  await post("/api/rules", { host: "mixed.case.test", action: "remove" });
  assert.deepEqual((await api(worker, env, "/api/rules")).json.rules, []);
});

test("changes the resolver only to a reachable HTTPS resolver", async () => {
  const other = "https://dns.example/dns-query";
  const refusing = "https://refuse.example/dns-query";
  const zone = resolver({ "www.site.test|1": { answers: [{ type: TYPE.A, data: "192.0.2.90", ttl: 300 }] }, "example.com|1": { answers: [{ type: TYPE.A, data: "192.0.2.1" }] } });
  const calls = network([
    [RESOLVER, zone.handle],
    [other, zone.handle],
    [refusing, async (request) => dnsReply(await request.bytes(), { rcode: 5 })]
  ]);
  for (const resolverUrl of ["http://dns.example/dns-query", "ftp://dns.example", "", "not a url"]) {
    assert.equal((await post("/api/settings", { resolver: resolverUrl })).json.error, "invalid_resolver", resolverUrl);
  }
  assert.equal((await post("/api/settings", { resolver: refusing })).json.error, "resolver_unreachable");
  assert.equal((await api(worker, env, "/api/state")).json.settings.resolver, RESOLVER);
  const saved = await post("/api/settings", { resolver: other });
  assert.equal(saved.json.settings.resolver, other);
  calls.length = 0;
  await ask(worker, env, query("www.site.test"));
  assert.deepEqual(calls.map((call) => call.url), [other]);
  await post("/api/settings", { resolver: RESOLVER });
  calls.length = 0;
  await post("/api/settings", { enabled: true });
  assert.equal(calls.length, 0);
});

test("adds, renames and removes devices", async () => {
  assert.equal((await post("/api/devices", { name: "  " })).json.error, "invalid_name");
  const { token } = (await post("/api/devices", { name: "Tablet" })).json;
  await post("/api/devices", { action: "rename", token, name: "Kitchen tablet" });
  assert.deepEqual(rows("SELECT name FROM devices WHERE token = ?1", token), [{ name: "Kitchen tablet" }]);
  await post("/api/devices", { action: "remove", token });
  assert.deepEqual(rows("SELECT name FROM devices WHERE token = ?1", token), []);
});

test("searches the last day of the log literally, by action, device and page", async () => {
  const now = Date.now();
  env.DB.sqlite.exec("DELETE FROM queries");
  const insert = env.DB.sqlite.prepare("INSERT INTO queries (id, at, token, name, type, action, source, rule) VALUES (?1, ?2, ?3, ?4, 'A', ?5, 'list', NULL)");
  insert.run(1, now - 2 * 86400000, TOKEN, "old_one.test", "block");
  insert.run(2, now - 1000, TOKEN, "a_b.test", "block");
  insert.run(3, now - 900, TOKEN, "axb.test", "allow");
  insert.run(4, now - 800, "other", "percent%name.test", "allow");
  for (let id = 10; id < 215; id += 1) insert.run(id, now - 500, TOKEN, `bulk${id}.test`, "allow");
  const names = async (params) => (await api(worker, env, `/api/log?${params}`)).json.log.map((row) => row.name);
  assert.deepEqual(await names("q=a_b"), ["a_b.test"]);
  assert.deepEqual(await names("q=%25"), ["percent%name.test"]);
  assert.deepEqual(await names("q=old_one"), []);
  assert.deepEqual(await names("action=block"), ["a_b.test"]);
  env.DB.sqlite.prepare("INSERT OR IGNORE INTO devices (token, name, created_at) VALUES ('other', 'Laptop', 5)").run();
  assert.deepEqual(await names("device=5"), ["percent%name.test"]);
  assert.equal((await names("token=other")).length, 200);
  const first = (await api(worker, env, "/api/log")).json;
  assert.equal(first.log.length, 200);
  assert.equal(first.more, true);
  assert.deepEqual(first.log.slice(0, 2).map((row) => row.id), [214, 213]);
  const next = (await api(worker, env, `/api/log?before=${first.log.at(-1).id}`)).json;
  assert.deepEqual(next.log.map((row) => row.id), [14, 13, 12, 11, 10, 4, 3, 2]);
  assert.equal(next.more, false);
  assert.deepEqual((await api(worker, env, "/api/log?after=213")).json.log.map((row) => row.id), [214]);
});

test("adds and removes list sources and asks for a rebuild each time", async () => {
  const hooks = [];
  network([
    [HOOK, (request) => (hooks.push(request.method), new Response("ok"))],
    ["https://lists.example/named.txt", () => new Response("! Title: Named List\n||a.test^\n")]
  ]);
  for (const url of ["http://lists.example/x.txt", "not a url", ""]) assert.equal((await post("/api/sources", { url })).json.error, "invalid_url", url);
  assert.equal(hooks.length, 0);
  await post("/api/sources", { url: "https://lists.example/typed.txt", name: "Typed" });
  await post("/api/sources", { url: "https://lists.example/named.txt" });
  assert.deepEqual(rows("SELECT url, name FROM sources WHERE url LIKE 'https://lists.example/%' ORDER BY url"), [
    { url: "https://lists.example/named.txt", name: "Named List" },
    { url: "https://lists.example/typed.txt", name: "Typed" }
  ]);
  await post("/api/sources", { action: "remove", url: "https://lists.example/typed.txt" });
  await post("/api/sources", { action: "remove", url: "https://lists.example/named.txt" });
  assert.deepEqual(hooks, ["POST", "POST", "POST", "POST"]);
  assert.equal(rows("SELECT url FROM sources WHERE url LIKE 'https://lists.example/%'").length, 0);
});

test("refuses changes sent from another site but still answers reads", async () => {
  const site = { "sec-fetch-site": "cross-site" };
  assert.equal((await api(worker, env, "/api/settings", { method: "POST", body: { enabled: false }, headers: site })).status, 403);
  assert.equal((await api(worker, env, "/api/rules", { method: "POST", body: { host: "example.com", action: "allow" }, headers: site })).status, 403);
  assert.equal((await api(worker, env, "/api/state", { headers: site })).status, 200);
});

test("sends a finished sign-in back to the dashboard", async () => {
  const signin = await api(worker, env, "/api/signin");
  assert.equal(signin.status, 302);
  assert.equal(signin.headers.get("location"), "https://localhost/");
});

test("logs client errors with a per-minute cap and answers unknown routes and methods", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  assert.equal((await post("/api/report", { message: "  " })).status, 200);
  for (let index = 0; index < 25; index += 1) await post("/api/report", { message: `boom ${index}`, route: "/" });
  assert.equal(logged.mock.callCount(), 19);
  assert.deepEqual(JSON.parse(logged.mock.calls[0].arguments[0]).error.message, "boom 0");
  assert.equal((await api(worker, env, "/api/nothing")).status, 404);
  assert.equal((await api(worker, env, "/api/settings")).status, 405);
  assert.equal((await api(worker, env, "/api/state", { method: "POST", body: {} })).status, 405);
});

test("every route the worker serves runs before the static dashboard", () => {
  const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.deepEqual(config.assets.run_worker_first.toSorted(), ["/api/*", "/dns-query", "/dns-query/*", "/profile.mobileconfig"]);
  assert.equal(config.assets.directory, "./public");
});

test("the page applies the stored theme before the stylesheet loads, under the key theme.js uses", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const key = readFileSync(new URL("../public/app/theme.js", import.meta.url), "utf8").match(/const STORAGE_KEY = "([^"]+)"/)[1];
  const head = html.slice(0, html.indexOf('<link rel="stylesheet"'));
  assert.ok(head.includes(`localStorage.getItem("${key}")`));
  assert.ok(head.includes(`document.querySelector('meta[name="color-scheme"]').content = theme`));
});

test("the service worker shell lists every app file exactly once", () => {
  const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const shell = [...sw.matchAll(/^\s+"(\/[^"]+)",?$/gm)].map((match) => match[1]);
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const modules = [...html.matchAll(/href="(\/app\/[^"]+\.js)"/g)].map((match) => match[1]);
  assert.equal(new Set(shell).size, shell.length);
  for (const module of modules) assert.ok(shell.includes(module), module);
  for (const path of shell) assert.doesNotThrow(() => readFileSync(new URL(`../public${path === "/" ? "/index.html" : path}`, import.meta.url)), path);
});

test("the Content-Security-Policy allows the page's own inline scripts and no others", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const policy = readFileSync(new URL("../public/_headers", import.meta.url), "utf8").match(/Content-Security-Policy: (.+)/)[1];
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`);
  assert.equal(policy, `script-src 'self' ${hashes.join(" ")}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; trusted-types sw; require-trusted-types-for 'script'`);
});
