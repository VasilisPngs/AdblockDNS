import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TYPE, RESOLVER, query, environment, brokenDatabase, network, resolver, ask } from "./helpers.mjs";

const A = (data) => ({ type: TYPE.A, data, ttl: 300 });

test("serves the devices and rules of the build snapshot when D1 is down from the start", async () => {
  const env = environment({ DB: brokenDatabase() });
  const upstream = resolver({ "www.site.test|1": { answers: [A("192.0.2.80")] } });
  const calls = network([[RESOLVER, upstream.handle]]);
  assert.equal((await ask(worker, env, query("tracker.test"))).dns.answers[0].data, "0.0.0.0");
  assert.equal((await ask(worker, env, query("snapshot.site.test"))).dns.answers[0].data, "0.0.0.0");
  assert.equal((await ask(worker, env, query("www.site.test"))).dns.answers[0].data, "192.0.2.80");
  assert.equal(calls[0].url, RESOLVER);
  assert.equal((await ask(worker, env, query("www.site.test"), { token: "abcdef12" })).response.status, 403);
});
