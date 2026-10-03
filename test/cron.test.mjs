import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { environment, context, network } from "./helpers.mjs";

const HOOK = "https://hooks.example/build";
const SOURCE = "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/pro.mini.txt";
const HOUR = 3600000;

async function run(env, head) {
  const hooks = [];
  const heads = [];
  network([
    [HOOK, (request) => (hooks.push(request.method), new Response("ok"))],
    [/^https:\/\/(cdn\.jsdelivr\.net|lists\.example)\//, (request) => (heads.push(request.headers.get("range")), head())]
  ]);
  const ctx = context();
  const now = Date.now();
  await worker.scheduled({ scheduledTime: now, cron: "17 * * * *" }, env, ctx);
  await ctx.settle();
  return { hooks, heads, now };
}

test("prunes the log after a day and errors after 30 days", async () => {
  const env = environment();
  const db = env.DB.sqlite;
  const now = Date.now();
  db.prepare("INSERT INTO queries (id, at, token, name, type, action, source) VALUES (1, ?1, 't', 'old.test', 'A', 'allow', 'none'), (2, ?2, 't', 'new.test', 'A', 'allow', 'none')").run(now - 25 * HOUR, now - HOUR);
  db.prepare("INSERT INTO errors (at, kind, message) VALUES (?1, 'x', 'old'), (?2, 'x', 'new')").run(now - 31 * 24 * HOUR, now - 24 * HOUR);
  await run(env, () => new Response("! Version: v1\n"));
  const names = (sql) => db.prepare(sql).all().map((row) => Object.values(row)[0]);
  assert.deepEqual(names("SELECT name FROM queries"), ["new.test"]);
  assert.deepEqual(names("SELECT message FROM errors"), ["new"]);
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
