import test from "node:test";
import assert from "node:assert/strict";
import { TYPE, RESOLVER, TOKEN, query, environment, database, brokenDatabase, network, resolver, ask, api } from "./helpers.mjs";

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

test("a cold isolate waits for D1 and answers with its rules, not the build snapshot", async () => {
  const worker = await cold();
  const { release, DB } = held(database());
  const env = environment({ DB });
  env.DB.sqlite.prepare("INSERT INTO rules (host, action, created_at) VALUES ('mine.site.test', 'block', 0)").run();
  network([[RESOLVER, resolver({ "snapshot.site.test|1": { answers: [A("192.0.2.31")] } }).handle]]);
  const first = ask(worker, env, query("snapshot.site.test"), { ctx: detached });
  await assert.rejects(within(first, 100));
  release();
  assert.equal((await first).dns.answers[0].data, "192.0.2.31");
  assert.equal((await ask(worker, env, query("x.mine.site.test"))).dns.answers[0].data, "0.0.0.0");
});

test("a device removed after the build is refused on a cold isolate", async () => {
  const worker = await cold();
  const env = environment();
  env.DB.sqlite.prepare("DELETE FROM devices WHERE token = ?1").run(TOKEN);
  network([[RESOLVER, resolver({}).handle]]);
  assert.equal((await ask(worker, env, query("tracker.test"))).response.status, 403);
});

test("protection turned off after the build applies on a cold isolate", async () => {
  const worker = await cold();
  const env = environment();
  env.DB.sqlite.prepare("UPDATE settings SET enabled = 0 WHERE id = 1").run();
  network([[RESOLVER, resolver({ "tracker.test|1": { answers: [A("192.0.2.50")] } }).handle]]);
  assert.equal((await ask(worker, env, query("tracker.test"))).dns.answers[0].data, "192.0.2.50");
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

test("a cold isolate falls back to the build snapshot only when D1 does not answer", async () => {
  const worker = await cold();
  const env = environment({ DB: brokenDatabase() });
  network([[RESOLVER, resolver({}).handle]]);
  assert.equal((await ask(worker, env, query("snapshot.site.test"))).dns.answers[0].data, "0.0.0.0");
  assert.equal((await ask(worker, env, query("tracker.test"))).dns.answers[0].data, "0.0.0.0");
});
