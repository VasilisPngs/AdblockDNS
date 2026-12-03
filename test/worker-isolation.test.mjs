import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TYPE, RESOLVER, query, environment, database, network, resolver, ask } from "./helpers.mjs";

const A = (data) => ({ type: TYPE.A, data, ttl: 300 });
const never = () => new Promise(() => {});

async function within(promise, ms = 1000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("stalled")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

function stallable(db) {
  const gate = { stall: false };
  gate.reached = new Promise((resolve) => (gate.hit = resolve));
  const hold = (call) => (...args) => (gate.stall ? (gate.hit(), never()) : call(...args));
  const wrap = (statement) => ({
    ...statement,
    bind: (...values) => wrap(statement.bind(...values)),
    first: hold(statement.first),
    all: hold(statement.all),
    run: hold(statement.run)
  });
  return { gate, DB: { ...db, prepare: (sql) => wrap(db.prepare(sql)), batch: hold(db.batch) } };
}

const { gate, DB } = stallable(database());
const env = environment({ DB });

test("a state read that stalls in one request does not hold up the next one", async () => {
  network([[RESOLVER, resolver({ "www.site.test|1": { answers: [A("192.0.2.1")] } }).handle]]);
  gate.stall = true;
  ask(worker, env, query("www.site.test"));
  await gate.reached;
  gate.stall = false;
  const second = await within(ask(worker, env, query("www.site.test")));
  assert.equal(second.dns.answers[0].data, "192.0.2.1");
});

test("an upstream answer that stalls for one request does not hold up the same question from another", async () => {
  const upstream = resolver({ "slow.site.test|1": { answers: [A("192.0.2.2")] } });
  let reached;
  const stalled = new Promise((resolve) => (reached = resolve));
  let first = true;
  network([[RESOLVER, (request) => (first ? ((first = false), reached(), never()) : upstream.handle(request))]]);
  ask(worker, env, query("slow.site.test"));
  await stalled;
  const second = await within(ask(worker, env, query("slow.site.test")));
  assert.equal(second.dns.answers[0].data, "192.0.2.2");
});
