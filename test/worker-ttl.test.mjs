import test from "node:test";
import assert from "node:assert/strict";
import { TYPE, RESOLVER, query, environment, network, resolver, ask } from "./helpers.mjs";

let isolate = 0;
const cold = async () => (await import(`../src/index.js?ttl=${++isolate}`)).default;
const A = (data, ttl = 300) => ({ type: TYPE.A, data, ttl });
const maxAge = (result) => Number(/max-age=(\d+)/.exec(result.response.headers.get("cache-control"))?.[1] ?? 0);
const negative = (minimum) => ({ rcode: 3, authority: [{ type: TYPE.SOA, ttl: 300, minimum, name: "site.test" }] });

test("a negative answer is never fresher than its SOA minimum, even under the floor", async () => {
  const worker = await cold();
  const env = environment();
  network([[RESOLVER, resolver({ "gone.site.test|1": negative(20), "long.site.test|1": negative(900) }).handle]]);
  const short = await ask(worker, env, query("gone.site.test"));
  assert.equal(short.dns.rcode, 3);
  assert.equal(maxAge(short), 20);
  assert.ok(short.dns.authority[0].ttl <= 20);
  const long = await ask(worker, env, query("long.site.test"));
  assert.equal(maxAge(long), 300);
});

test("a stale negative answer stays within its SOA minimum and one with a zero minimum is asked again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const worker = await cold();
  const env = environment();
  const upstream = resolver({ "gone.site.test|1": negative(20), "zero.site.test|1": negative(0) });
  network([[RESOLVER, upstream.handle]]);
  await ask(worker, env, query("gone.site.test"));
  await ask(worker, env, query("zero.site.test"));
  t.mock.timers.tick(60000);
  const before = upstream.handled.length;
  const stale = await ask(worker, env, query("gone.site.test"));
  assert.equal(maxAge(stale), 20);
  assert.ok(stale.dns.authority[0].ttl <= 20);
  const zero = await ask(worker, env, query("zero.site.test"));
  assert.equal(zero.response.headers.get("cache-control"), "no-store");
  assert.ok(upstream.handled.slice(before).some((asked) => asked.question.name === "zero.site.test"));
});

test("a replayed answer ages the TTLs of its additional records too", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const worker = await cold();
  const env = environment();
  network([[RESOLVER, resolver({ "www.site.test|1": { answers: [A("192.0.2.60")], additional: [{ ...A("192.0.2.61"), name: "ns.site.test" }] } }).handle]]);
  await ask(worker, env, query("www.site.test"));
  t.mock.timers.tick(100000);
  const replayed = await ask(worker, env, query("www.site.test"));
  assert.equal(replayed.dns.answers[0].ttl, 200);
  assert.equal(replayed.dns.additional[0].ttl, 200);
});

test("answers cached from one resolver are not reused after switching to another", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const worker = await cold();
  const env = environment();
  const other = "https://security.cloudflare-dns.com/dns-query";
  network([
    [RESOLVER, resolver({ "www.site.test|1": { answers: [A("192.0.2.70")] } }).handle],
    [other, resolver({ "www.site.test|1": { answers: [A("192.0.2.71")] } }).handle]
  ]);
  assert.equal((await ask(worker, env, query("www.site.test"))).dns.answers[0].data, "192.0.2.70");
  env.DB.sqlite.prepare("UPDATE settings SET resolver = ?1 WHERE id = 1").run(other);
  t.mock.timers.tick(20000);
  await ask(worker, env, query("refresh.site.test"));
  assert.equal((await ask(worker, env, query("www.site.test"))).dns.answers[0].data, "192.0.2.71");
});
