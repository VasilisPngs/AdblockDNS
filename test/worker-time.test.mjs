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

test("records last seen at most once a minute", async (t) => {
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
  t.mock.timers.tick(31000);
  await ask(worker, env, query("ads.example"));
  assert.equal(row("SELECT last_seen_at FROM devices WHERE token = ?1", TOKEN).last_seen_at, start + 61000);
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

test("keeps the upstream TTL, counts it down from cache and refetches after an hour at most", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3 * HOUR });
  const handled = serve({
    "long.site.test|1": { answers: [A("192.0.2.80", 300)] },
    "day.site.test|1": { answers: [A("192.0.2.81", 86400)] }
  });
  const first = await ask(worker, env, query("long.site.test"));
  assert.equal(first.dns.answers[0].ttl, 300);
  assert.equal(first.response.headers.get("cache-control"), "max-age=300");
  t.mock.timers.tick(100000);
  const later = await ask(worker, env, query("long.site.test"));
  assert.equal(later.dns.answers[0].ttl, 200);
  assert.equal(later.response.headers.get("cache-control"), "max-age=200");
  assert.equal(handled.length, 1);
  const day = await ask(worker, env, query("day.site.test"));
  assert.equal(day.dns.answers[0].ttl, 86400);
  assert.equal(day.response.headers.get("cache-control"), "max-age=3600");
  t.mock.timers.tick(1800000);
  const halfway = await ask(worker, env, query("day.site.test"));
  assert.equal(halfway.dns.answers[0].ttl, 84600);
  assert.equal(halfway.response.headers.get("cache-control"), "max-age=1800");
  assert.equal(handled.length, 2);
  t.mock.timers.tick(1900000);
  const refetched = await ask(worker, env, query("day.site.test"));
  assert.equal(refetched.dns.answers[0].ttl, 86400);
  assert.equal(handled.length, 3);
});
