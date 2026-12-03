import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TYPE, RESOLVER, query, environment, database, network, resolver, ask, api } from "./helpers.mjs";

const A = (data) => ({ type: TYPE.A, data, ttl: 300 });
const STATE = new Set(["SELECT enabled, resolver, log_enabled FROM settings WHERE id = 1", "SELECT host, action FROM rules", "SELECT token FROM devices"]);

async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("stalled")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

const LATER = "fedcba9876543210fedcba9876543210";

function instrumented(db) {
  const probe = { reads: 0, failNext: 0, hold: null };
  const stateOf = new WeakSet();
  const mark = (sql, statement) => {
    if (!STATE.has(sql)) return statement;
    const tagged = { ...statement, bind: (...values) => mark(sql, statement.bind(...values)) };
    stateOf.add(tagged);
    return tagged;
  };
  const batch = async (statements) => {
    if (statements.some((statement) => stateOf.has(statement))) {
      probe.reads += 1;
      if (probe.hold) await probe.hold;
      if (probe.failNext > 0) {
        probe.failNext -= 1;
        throw new Error("D1_ERROR: unavailable");
      }
    }
    return db.batch(statements);
  };
  return { probe, DB: { ...db, prepare: (sql) => mark(sql, db.prepare(sql)), batch } };
}

test("a burst on a cold isolate reads the state from D1 once", async () => {
  const { probe, DB } = instrumented(database());
  const env = environment({ DB });
  network([[RESOLVER, resolver({ "www.site.test|1": { answers: [A("192.0.2.10")] } }).handle]]);
  let release;
  probe.hold = new Promise((resolve) => (release = resolve));
  const burst = Array.from({ length: 20 }, (_, index) => ask(worker, env, query(index % 2 ? "tracker.test" : "www.site.test")));
  probe.hold = null;
  release();
  const answers = (await Promise.all(burst)).map((result) => result.dns.answers[0].data);
  assert.equal(probe.reads, 1);
  assert.deepEqual([...new Set(answers)].sort(), ["0.0.0.0", "192.0.2.10"]);
});

test("requests waiting on a state read that fails read the state themselves", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - 60000 });
  const { probe, DB } = instrumented(database());
  const env = environment({ DB });
  network([[RESOLVER, resolver({}).handle]]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "noop.site.test", action: "remove" } });
  let release;
  probe.hold = new Promise((resolve) => (release = resolve));
  probe.failNext = 1;
  env.DB.sqlite.prepare("INSERT INTO devices (token, name, created_at) VALUES (?1, 'Laptop', 0)").run(LATER);
  const owner = ask(worker, env, query("tracker.test"), { token: LATER });
  const waiting = [1, 2, 3].map(() => ask(worker, env, query("tracker.test"), { token: LATER }));
  probe.hold = null;
  release();
  assert.equal((await owner).response.status, 403);
  assert.deepEqual((await Promise.all(waiting)).map((result) => result.dns.answers[0].data), ["0.0.0.0", "0.0.0.0", "0.0.0.0"]);
});

test("a rule saved while a state read is in flight is served without waiting for that read", async () => {
  const { probe, DB } = instrumented(database());
  const env = environment({ DB });
  network([[RESOLVER, resolver({ "x.mine.site.test|1": { answers: [A("192.0.2.20")] } }).handle]]);
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "noop.site.test", action: "remove" } });
  let release;
  probe.hold = new Promise((resolve) => (release = resolve));
  const stale = ask(worker, env, query("x.mine.site.test"));
  probe.hold = null;
  await api(worker, env, "/api/rules", { method: "POST", body: { host: "mine.site.test", action: "block" } });
  const fresh = await within(ask(worker, env, query("x.mine.site.test")), 200);
  assert.equal(fresh.dns.answers[0].data, "0.0.0.0");
  release();
  await stale;
  assert.equal((await ask(worker, env, query("y.mine.site.test"))).dns.answers[0].data, "0.0.0.0");
});
