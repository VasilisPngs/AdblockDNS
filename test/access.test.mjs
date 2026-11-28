import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { RESOLVER, TOKEN, query, environment, network, resolver, ask, api } from "./helpers.mjs";

const env = environment();
const CERTS = "https://team.example/cdn-cgi/access/certs";
const HOST = "adblock.example";
const encode = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const pair = () => crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const keys = { one: await pair(), two: await pair() };
const published = new Set(["one"]);
let certsDown = false;

async function jwks() {
  if (certsDown) return new Response("down", { status: 502 });
  const list = [];
  for (const kid of published) list.push({ ...(await crypto.subtle.exportKey("jwk", keys[kid].publicKey)), kid, alg: "RS256" });
  return Response.json({ keys: list });
}

async function sign({ kid = "one", key = kid, ...overrides } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://team.example", aud: ["aud-1"], exp: now + 600, iat: now, nbf: now, ...overrides };
  const unsigned = `${encode({ alg: "RS256", kid, typ: "JWT" })}.${encode(claims)}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys[key].privateKey, new TextEncoder().encode(unsigned));
  return `${unsigned}.${Buffer.from(signature).toString("base64url")}`;
}

const state = (token, options = {}) =>
  api(worker, options.env || env, "/api/state", { host: HOST, headers: token ? { "cf-access-jwt-assertion": token } : {}, ...options });

const setup = () => {
  const certs = [];
  const calls = network([
    [CERTS, (request) => (certs.push(request), jwks())],
    [RESOLVER, resolver({}).handle]
  ]);
  return { certs, calls };
};

test("guards every API route and the profile, but not DNS or the dashboard files", async () => {
  setup();
  for (const [path, method] of [["/api/state", "GET"], ["/api/rules", "POST"], ["/api/settings", "POST"], ["/api/devices", "POST"], ["/api/sources", "POST"], ["/api/log", "GET"], ["/profile.mobileconfig", "GET"]]) {
    const response = await api(worker, env, path, { method, host: HOST, body: method === "POST" ? {} : undefined });
    assert.equal(response.status, 403, path);
  }
  assert.equal((await ask(worker, env, query("ads.example"))).dns.answers[0].data, "0.0.0.0");
  const page = await worker.fetch(new Request(`https://${HOST}/`), env, { waitUntil() {} });
  assert.equal(await page.text(), "asset");
});

test("accepts a valid Access token from the header or the cookie and fetches keys once", async () => {
  const { certs } = setup();
  assert.equal((await state(await sign())).status, 200);
  assert.equal((await api(worker, env, "/api/state", { host: HOST, headers: { cookie: `a=b; CF_Authorization=${await sign()}` } })).status, 200);
  assert.equal(certs.length, 1);
});

test("rejects expired, early, foreign, unsigned or tampered tokens", async () => {
  setup();
  const now = Math.floor(Date.now() / 1000);
  const good = await sign();
  const [head, body] = good.split(".");
  const cases = {
    expired: await sign({ exp: now - 1 }),
    "no expiry": await sign({ exp: undefined }),
    "not yet valid": await sign({ nbf: now + 600 }),
    "issued in the future": await sign({ iat: now + 600 }),
    "other audience": await sign({ aud: ["someone-else"] }),
    "other issuer": await sign({ iss: "https://evil.example" }),
    "signed by another key": await sign({ key: "two" }),
    "alg none": `${encode({ alg: "none", kid: "one" })}.${body}.`,
    "HS256 header": `${encode({ alg: "HS256", kid: "one" })}.${body}.${good.split(".")[2]}`,
    tampered: `${head}.${encode({ iss: "https://team.example", aud: ["aud-1"], exp: now + 600, sub: "admin" })}.${good.split(".")[2]}`,
    "null header": `bnVsbA.${body}.${good.split(".")[2]}`,
    "null claims": `${head}.bnVsbA.${good.split(".")[2]}`,
    "invalid base64url signature": `${head}.${body}.===`,
    "two parts": `${head}.${body}`,
    garbage: "not-a-token"
  };
  for (const [label, token] of Object.entries(cases)) assert.equal((await state(token)).status, 403, label);
});

test("fails closed without Access settings and reports an outage of the key endpoint as 503", async () => {
  setup();
  assert.equal((await state(await sign(), { env: { ...env, ACCESS_AUD: "" } })).status, 403);
  published.add("two");
  certsDown = true;
  const outage = await state(await sign({ kid: "two" }));
  assert.equal(outage.status, 503);
  assert.equal(outage.json.error, "access_unavailable");
  certsDown = false;
});

test("picks up rotated keys and refuses a kid that is not published", async () => {
  published.add("two");
  const { certs } = setup();
  assert.equal((await state(await sign({ kid: "two" }))).status, 200);
  assert.equal(certs.length, 1);
  published.delete("two");
  assert.equal((await state(await sign({ kid: "three", key: "two" }))).status, 403);
  const afterMiss = certs.length;
  assert.equal((await state(await sign({ kid: "three", key: "two" }))).status, 403);
  assert.equal(certs.length, afterMiss);
});

test("the profile carries the device's own DNS endpoint and escapes its name", async () => {
  setup();
  env.DB.sqlite.prepare("UPDATE devices SET name = ?1 WHERE token = ?2").run("Kid's <iPad> & more", TOKEN);
  const headers = { "cf-access-jwt-assertion": await sign() };
  const profile = await api(worker, env, "/profile.mobileconfig?device=0", { host: HOST, headers });
  assert.equal(profile.status, 200);
  assert.equal(profile.headers.get("content-type"), "application/x-apple-aspen-config");
  assert.equal(profile.headers.get("content-disposition"), 'attachment; filename="Kid-s-iPad-more.mobileconfig"');
  assert.match(profile.text, /<string>Adblock \(Kid's &lt;iPad&gt; &amp; more\)<\/string>/);
  const declarations = [...profile.text.matchAll(/<data>([^<]+)<\/data>/g)].map((match) => JSON.parse(Buffer.from(match[1], "base64").toString("utf8")));
  const dns = declarations.find((item) => item.Type === "com.apple.configuration.network.dns-settings");
  assert.deepEqual(dns.Payload.DNSSettings, { DNSProtocol: "HTTPS", ServerURL: `https://${HOST}/dns-query/${TOKEN}` });
  env.DB.sqlite.prepare("UPDATE devices SET name = ?1 WHERE token = ?2").run("Κινητό", TOKEN);
  const greekProfile = await api(worker, env, "/profile.mobileconfig?device=0", { host: HOST, headers });
  assert.equal(greekProfile.headers.get("content-disposition"), `attachment; filename="adblock.mobileconfig"; filename*=UTF-8''${encodeURIComponent("Κινητό.mobileconfig")}`);
  assert.equal((await api(worker, env, "/profile.mobileconfig?device=99", { host: HOST, headers })).status, 404);
  assert.equal((await api(worker, env, `/profile.mobileconfig?token=${TOKEN}`, { host: HOST, headers })).status, 404);
});

const never = () => new Promise(() => {});

async function within(promise, ms = 1000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("stalled")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

test("a key fetch that stalls in one request does not hold up the next one", async () => {
  keys.four = await pair();
  published.add("four");
  let reached;
  const stalled = new Promise((resolve) => (reached = resolve));
  let first = true;
  network([[CERTS, () => (first ? ((first = false), reached(), never()) : jwks())]]);
  state(await sign({ kid: "four" }));
  await stalled;
  assert.equal((await within(state(await sign({ kid: "four" })))).status, 200);
});
