import test from "node:test";
import assert from "node:assert/strict";
import { TYPE, RESOLVER, query, environment, database, brokenDatabase, context, network, resolver, ask, api } from "./helpers.mjs";

const A = (data) => ({ type: TYPE.A, data, ttl: 300 });
const LATER = "fedcba9876543210fedcba9876543210";
let isolate = 0;
const cold = async () => (await import(`../src/index.js?isolate=${++isolate}`)).default;
const detached = { waitUntil: () => {}, passThroughOnException: () => {}, settle: async () => {} };

function held(db) {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const wrap = (statement) => {
    const wait = (call) => async (...args) => {
      await gate;
      return call(...args);
    };
    return { ...statement, bind: (...values) => wrap(statement.bind(...values)), first: wait(statement.first), all: wait(statement.all) };
  };
  return { release, DB: { ...db, prepare: (sql) => wrap(db.prepare(sql)) } };
}

const within = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("waited for D1")), ms))]);

test("a cold isolate answers its devices from the build snapshot without waiting for D1, then switches to D1", async () => {
  const worker = await cold();
  const { release, DB } = held(database());
  const env = environment({ DB });
  env.DB.sqlite.prepare("INSERT INTO rules (host, action, created_at) VALUES ('mine.site.test', 'block', 0)").run();
  network([[RESOLVER, resolver({ "x.mine.site.test|1": { answers: [A("192.0.2.30")] }, "snapshot.site.test|1": { answers: [A("192.0.2.31")] } }).handle]]);
  assert.equal((await within(ask(worker, env, query("tracker.test"), { ctx: detached }), 200)).dns.answers[0].data, "0.0.0.0");
  assert.equal((await within(ask(worker, env, query("snapshot.site.test"), { ctx: detached }), 200)).dns.answers[0].data, "0.0.0.0");
  assert.equal((await within(ask(worker, env, query("x.mine.site.test"), { ctx: detached }), 200)).dns.answers[0].data, "192.0.2.30");
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal((await ask(worker, env, query("x.mine.site.test"))).dns.answers[0].data, "0.0.0.0");
  assert.equal((await ask(worker, env, query("snapshot.site.test"))).dns.answers[0].data, "192.0.2.31");
});

test("a device added after the build waits for D1 on a cold isolate instead of being refused", async () => {
  const worker = await cold();
  const env = environment();
  env.DB.sqlite.prepare("INSERT INTO devices (token, name, created_at) VALUES (?1, 'Laptop', 0)").run(LATER);
  network([[RESOLVER, resolver({}).handle]]);
  assert.equal((await ask(worker, env, query("tracker.test"), { token: LATER })).dns.answers[0].data, "0.0.0.0");
  assert.equal((await ask(worker, env, query("tracker.test"), { token: "abcdef12" })).response.status, 403);
});

test("a rule saved from the dashboard applies at once even before the isolate has read D1", async () => {
  const worker = await cold();
  const env = environment();
  network([[RESOLVER, resolver({ "x.mine.site.test|1": { answers: [A("192.0.2.40")] } }).handle]]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "mine.site.test", action: "block" } });
  assert.equal((await ask(worker, env, query("x.mine.site.test"))).dns.answers[0].data, "0.0.0.0");
});

test("a snapshot answer is logged with its real time once D1 says logging is on", async () => {
  const worker = await cold();
  const { release, DB } = held(database());
  const env = environment({ DB });
  network([[RESOLVER, resolver({}).handle]]);
  const ctx = context();
  await within(ask(worker, env, query("tracker.test"), { ctx: { ...ctx, settle: async () => {} } }), 200);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM queries").get().n, 0);
  release();
  await ctx.settle();
  const rows = env.DB.sqlite.prepare("SELECT name, action, source, ms FROM queries").all().map((row) => ({ ...row }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "tracker.test");
  assert.equal(rows[0].source, "list");
  assert.ok(rows[0].ms < 50);
});

test("a snapshot answer is dropped, not logged, when D1 says logging is off or does not answer", async () => {
  const off = await cold();
  const { release, DB } = held(database());
  const env = environment({ DB });
  env.DB.sqlite.prepare("UPDATE settings SET log_enabled = 0 WHERE id = 1").run();
  network([[RESOLVER, resolver({}).handle]]);
  const ctx = context();
  await within(ask(off, env, query("tracker.test"), { ctx: { ...ctx, settle: async () => {} } }), 200);
  release();
  await ctx.settle();
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM queries").get().n, 0);
  const down = await cold();
  const broken = environment({ DB: brokenDatabase() });
  assert.equal((await ask(down, broken, query("tracker.test"))).dns.answers[0].data, "0.0.0.0");
});
