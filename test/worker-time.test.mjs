import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TYPE, RESOLVER, TOKEN, query, environment, network, resolver, ask } from "./helpers.mjs";

const env = environment();
const HOUR = 3600000;
const A = (data, ttl = 300) => ({ type: TYPE.A, data, ttl });
const serve = (zone) => {
  const upstream = resolver(zone);
  network([[RESOLVER, upstream.handle]]);
  return upstream.handled;
};
const row = (sql, ...params) => ({ ...env.DB.sqlite.prepare(sql).get(...params) });

test("flushes per-device usage every minute and records last seen at most once a minute", async (t) => {
  const start = Math.floor(Date.now() / HOUR) * HOUR + 10 * 60000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  serve({ "count.site.test|1": { answers: [A("192.0.2.60")] } });
  await ask(worker, env, query("ads.example"));
  assert.equal(row("SELECT last_seen_at FROM devices WHERE token = ?1", TOKEN).last_seen_at, start);
  await ask(worker, env, query("count.site.test"));
  t.mock.timers.tick(30000);
  await ask(worker, env, query("count.site.test"));
  await ask(worker, env, query("count.site.test"));
  assert.equal(row("SELECT last_seen_at FROM devices WHERE token = ?1", TOKEN).last_seen_at, start);
  assert.equal(row("SELECT COUNT(*) AS n FROM usage").n, 0);
  t.mock.timers.tick(31000);
  await ask(worker, env, query("ads.example"));
  assert.equal(row("SELECT last_seen_at FROM devices WHERE token = ?1", TOKEN).last_seen_at, start + 61000);
  assert.deepEqual(row("SELECT requests, waited_upstream, cached, blocked FROM usage WHERE token = ?1 AND hour = ?2", TOKEN, Math.floor(start / HOUR)), {
    requests: 5,
    waited_upstream: 1,
    cached: 2,
    blocked: 2
  });
  assert.equal(row("SELECT count FROM usage_names WHERE token = ?1 AND name = 'ads.example' AND type = 'A'", TOKEN).count, 2);
});

test("logs a repeated name again in the next hour", async (t) => {
  const start = Math.floor(Date.now() / HOUR) * HOUR + 5 * 60000;
  t.mock.timers.enable({ apis: ["Date"], now: start });
  serve({});
  await ask(worker, env, query("hourly.site.test"));
  await ask(worker, env, query("hourly.site.test"));
  t.mock.timers.tick(HOUR);
  await ask(worker, env, query("hourly.site.test"));
  assert.equal(row("SELECT COUNT(*) AS n FROM queries WHERE name = 'hourly.site.test'").n, 2);
});

test("serves an expired answer for one more minute while refreshing it in the background", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * HOUR });
  let version = 0;
  const handled = serve({ "stale.site.test|1": () => ({ answers: [A(`192.0.2.${70 + version++}`, 60)] }) });
  const first = await ask(worker, env, query("stale.site.test"));
  assert.equal(first.dns.answers[0].data, "192.0.2.70");
  t.mock.timers.tick(61000);
  const stale = await ask(worker, env, query("stale.site.test"));
  assert.equal(stale.dns.answers[0].data, "192.0.2.70");
  assert.equal(stale.dns.answers[0].ttl, 30);
  assert.equal(stale.response.headers.get("cache-control"), "max-age=30");
  assert.equal(handled.length, 2);
  t.mock.timers.tick(1000);
  const refreshed = await ask(worker, env, query("stale.site.test"));
  assert.equal(refreshed.dns.answers[0].data, "192.0.2.71");
  assert.equal(handled.length, 2);
  t.mock.timers.tick(122000);
  const expired = await ask(worker, env, query("stale.site.test"));
  assert.equal(expired.dns.answers[0].data, "192.0.2.72");
  assert.equal(handled.length, 3);
});
