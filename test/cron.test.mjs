import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { environment, context, network } from "./helpers.mjs";

const HOOK = "https://hooks.example/build";
const SOURCE = "https://adguardteam.github.io/HostlistsRegistry/assets/filter_1.txt";
const HOUR = 3600000;

async function run(env, head) {
  const hooks = [];
  const heads = [];
  network([
    [HOOK, (request) => (hooks.push(request.method), new Response("ok"))],
    [/^https:\/\/(adguardteam\.github\.io|lists\.example)\//, (request) => (heads.push(request.headers.get("range")), head())]
  ]);
  const ctx = context();
  const now = Date.now();
  await worker.scheduled({ scheduledTime: now, cron: "17 * * * *" }, env, ctx);
  await ctx.settle();
  return { hooks, heads, now };
}

test("prunes the log after a day, errors after 30 days and usage after 7 days", async () => {
  const env = environment();
  const db = env.DB.sqlite;
  const now = Date.now();
  const hour = Math.floor(now / HOUR);
  db.prepare("INSERT INTO queries (id, at, token, name, type, action, source) VALUES (1, ?1, 't', 'old.test', 'A', 'allow', 'none'), (2, ?2, 't', 'new.test', 'A', 'allow', 'none')").run(now - 25 * HOUR, now - HOUR);
  db.prepare("INSERT INTO errors (at, kind, message) VALUES (?1, 'x', 'old'), (?2, 'x', 'new')").run(now - 31 * 24 * HOUR, now - 24 * HOUR);
  db.prepare("INSERT INTO usage (hour, token, requests, waited_upstream, cached, blocked) VALUES (?1, 't', 1, 0, 0, 0), (?2, 't', 1, 0, 0, 0)").run(hour - 8 * 24, hour - 1);
  db.prepare("INSERT INTO usage_names (hour, token, name, type, count) VALUES (?1, 't', 'a.test', 'A', 1), (?2, 't', 'a.test', 'A', 1)").run(hour - 8 * 24, hour - 1);
  await run(env, () => new Response("! Version: v1\n"));
  const names = (sql) => db.prepare(sql).all().map((row) => Object.values(row)[0]);
  assert.deepEqual(names("SELECT name FROM queries"), ["new.test"]);
  assert.deepEqual(names("SELECT message FROM errors"), ["new"]);
  assert.deepEqual(names("SELECT hour FROM usage"), [hour - 1]);
  assert.deepEqual(names("SELECT hour FROM usage_names"), [hour - 1]);
});

test("asks for a rebuild only when a source publishes a new version", async () => {
  const env = environment({ DEPLOY_HOOK: HOOK });
  const same = await run(env, () => new Response("! Title: AdGuard\n! Version: v1\n"));
  assert.deepEqual(same.hooks, []);
  assert.deepEqual(same.heads, ["bytes=0-4095"]);
  assert.deepEqual((await run(env, () => new Response("! Version: v2\n"))).hooks, ["POST"]);
  assert.deepEqual((await run(env, () => new Response("unavailable", { status: 503 }))).hooks, []);
  assert.deepEqual((await run(env, () => new Response("0.0.0.0 a.test\n", { headers: { etag: '"e1"' } }))).hooks, ["POST"]);
});

test("asks for a rebuild when the sources differ from the compiled list", async () => {
  const env = environment({ DEPLOY_HOOK: HOOK });
  env.DB.sqlite.prepare("INSERT INTO sources (url, name, created_at) VALUES ('https://lists.example/extra.txt', 'Extra', 1)").run();
  const added = await run(env, () => new Response("! Version: v1\n"));
  assert.deepEqual(added.hooks, ["POST"]);
  assert.deepEqual(added.heads, []);
  env.DB.sqlite.prepare("DELETE FROM sources").run();
  assert.deepEqual((await run(env, () => new Response("! Version: v1\n"))).hooks, ["POST"]);
});

test("never calls a deploy hook that is not configured", async () => {
  const env = environment();
  assert.deepEqual((await run(env, () => new Response("! Version: v9\n"))).hooks, []);
  env.DB.sqlite.prepare(`UPDATE sources SET url = 'https://lists.example/other.txt' WHERE url = '${SOURCE}'`).run();
  assert.deepEqual((await run(env, () => new Response("! Version: v1\n"))).hooks, []);
});
