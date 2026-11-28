import test from "node:test";
import assert from "node:assert/strict";
import {
  readQuestion,
  blockedResponse,
  normalizeQuery,
  cnameTargets,
  minimumTtl,
  decrementTtl,
  setTtl,
  boostTtl,
  answersQuery,
  withoutOpt,
  extendedRcode,
  edeOptions,
  respond,
  servfail,
  badVersion,
  EXTENDED_BADVERS
} from "../src/dns.js";
import { query, answer, parse, TYPE } from "./helpers.mjs";

const question = (message) => readQuestion(message);

test("reads the question in lower case and rejects malformed ones", () => {
  const read = question(query("WWW.Example.Test", TYPE.AAAA));
  assert.deepEqual({ name: read.name, type: read.type, class: read.class }, { name: "www.example.test", type: TYPE.AAAA, class: 1 });
  assert.equal(question(query("a.test", TYPE.A, { questions: 2 })), null);
  assert.equal(question(query("a.test").subarray(0, 15)), null);
  assert.equal(question(new Uint8Array(12)), null);
  const oversized = query("a.test");
  oversized[12] = 64;
  assert.equal(question(oversized), null);
});

test("blocks A with 0.0.0.0, AAAA with :: and every other type with an empty answer and SOA", () => {
  const a = query("ads.example", TYPE.A, { id: 0xbeef });
  const blockedA = parse(blockedResponse(a, question(a), 60));
  assert.equal(blockedA.id, 0xbeef);
  assert.ok(blockedA.qr && blockedA.rd && blockedA.ra);
  assert.equal(blockedA.rcode, 0);
  assert.equal(blockedA.question.name, "ads.example");
  assert.deepEqual(blockedA.answers, [{ name: "ads.example", type: TYPE.A, ttl: 60, data: "0.0.0.0" }]);

  const aaaa = query("ads.example", TYPE.AAAA);
  const blockedAaaa = parse(blockedResponse(aaaa, question(aaaa), 60));
  assert.deepEqual(blockedAaaa.answers[0].data, new Array(16).fill(0));

  for (const type of [TYPE.HTTPS, TYPE.TXT, TYPE.CNAME]) {
    const other = query("ads.example", type);
    const blocked = parse(blockedResponse(other, question(other), 60));
    assert.equal(blocked.rcode, 0);
    assert.equal(blocked.answers.length, 0);
    assert.equal(blocked.authority.length, 1);
    assert.equal(blocked.authority[0].type, TYPE.SOA);
    assert.equal(blocked.authority[0].ttl, 60);
    assert.equal(blocked.authority[0].data.minimum, 60);
  }
});

test("servfail and BADVERS keep the question and drop every record", () => {
  const message = query("a.test", TYPE.A, { edns: true });
  const failed = parse(servfail(message, question(message)));
  assert.equal(failed.rcode, 2);
  assert.deepEqual(failed.counts, [1, 0, 0, 0]);
  const bad = parse(respond(badVersion(message, question(message)), { edns: true, dnssecOk: false }, EXTENDED_BADVERS));
  assert.equal(bad.rcode, 0);
  assert.equal(bad.opt.extended, EXTENDED_BADVERS);
});

test("normalizes the query to one clean OPT and reads what the client asked for", () => {
  const message = query("a.test", TYPE.A, { edns: true, dnssecOk: true, checkingDisabled: true, padding: true });
  const { forward, client } = normalizeQuery(message, question(message));
  assert.deepEqual(client, { edns: true, version: 0, dnssecOk: true, checkingDisabled: true, padding: true });
  const sent = parse(forward);
  assert.deepEqual(sent.counts, [1, 0, 0, 1]);
  assert.equal(sent.opt.udp, 1232);
  assert.equal(sent.opt.dnssecOk, true);
  assert.deepEqual(sent.opt.options, []);
  assert.equal(forward[3] & 0x10, 0x10);

  const plain = query("a.test");
  const normalized = normalizeQuery(plain, question(plain));
  assert.equal(normalized.client.edns, false);
  assert.equal(parse(normalized.forward).opt.dnssecOk, false);
  assert.equal(normalizeQuery(query("a.test", TYPE.A, { edns: true, version: 1 }), question(query("a.test"))).client.version, 1);
});

test("follows CNAME targets through compression pointers", () => {
  const message = query("www.site.test");
  const reply = answer(message, {
    answers: [
      { type: TYPE.CNAME, data: "edge.cdn-tracker.example", ttl: 300 },
      { name: "edge.cdn-tracker.example", type: TYPE.CNAME, raw: [4, ...Buffer.from("last"), 0xc0, 0x0c], ttl: 300 },
      { name: "last.www.site.test", type: TYPE.A, data: "192.0.2.1", ttl: 300 }
    ]
  });
  assert.deepEqual(cnameTargets(reply), ["edge.cdn-tracker.example", "last.www.site.test"]);
  assert.deepEqual(cnameTargets(answer(message, { answers: [{ type: TYPE.A, data: "192.0.2.1" }] })), []);
});

test("takes the minimum TTL from answers, then from the SOA of a negative answer", () => {
  const message = query("a.test");
  assert.equal(minimumTtl(answer(message, { answers: [{ type: TYPE.A, data: "192.0.2.1", ttl: 900 }, { type: TYPE.A, data: "192.0.2.2", ttl: 120 }] })), 120);
  assert.equal(minimumTtl(answer(message, { rcode: 3, authority: [{ type: TYPE.SOA, ttl: 600, minimum: 90, name: "test" }] })), 90);
  assert.equal(minimumTtl(answer(message, { rcode: 3, authority: [{ type: TYPE.SOA, ttl: 30, minimum: 900, name: "test" }] })), 30);
  assert.equal(minimumTtl(answer(message, {})), 0);
});

test("rewrites TTLs of answers and authority without touching the OPT record", () => {
  const message = query("a.test", TYPE.A, { edns: true, dnssecOk: true });
  const reply = () =>
    answer(message, {
      answers: [{ type: TYPE.A, data: "192.0.2.1", ttl: 100 }],
      authority: [{ type: TYPE.SOA, ttl: 40, minimum: 60, name: "test" }]
    });
  const aged = parse(decrementTtl(reply(), 70));
  assert.deepEqual([aged.answers[0].ttl, aged.authority[0].ttl], [30, 1]);
  assert.equal(aged.opt.dnssecOk, true);
  assert.equal(aged.opt.extended, 0);
  assert.deepEqual(parse(setTtl(reply(), 30)).answers.map((record) => record.ttl), [30]);
  const boosted = parse(boostTtl(reply(), 60));
  assert.deepEqual([boosted.answers[0].ttl, boosted.authority[0].ttl], [100, 60]);
  assert.equal(boosted.opt.dnssecOk, true);
});

test("accepts an upstream answer only when ID, opcode and question all match", () => {
  const message = query("a.test", TYPE.A, { id: 7 });
  const good = answer(message, { answers: [{ type: TYPE.A, data: "192.0.2.1" }] });
  assert.equal(answersQuery(message, good), true);
  assert.equal(answersQuery(message, answer(message, { id: 8 })), false);
  assert.equal(answersQuery(message, answer(query("b.test", TYPE.A, { id: 7 }))), false);
  assert.equal(answersQuery(message, answer(query("a.test", TYPE.AAAA, { id: 7 }))), false);
  const notResponse = good.slice();
  notResponse[2] &= 0x7f;
  assert.equal(answersQuery(message, notResponse), false);
  const otherOpcode = good.slice();
  otherOpcode[2] |= 0x10;
  assert.equal(answersQuery(message, otherOpcode), false);
  assert.equal(answersQuery(message, good.subarray(0, 11)), false);
});

test("strips the OPT record and reads extended error codes", () => {
  const message = query("a.test", TYPE.A, { edns: true });
  const failed = answer(message, { rcode: 2, ede: 22 });
  assert.equal(edeOptions(failed).length, 1);
  assert.equal(extendedRcode(failed), 0);
  const stripped = withoutOpt(failed);
  assert.equal(parse(stripped).opt, null);
  assert.equal(parse(stripped).counts[3], 0);
  const plain = answer(query("a.test"), {});
  assert.equal(withoutOpt(plain), plain);
  assert.deepEqual(edeOptions(plain), []);
});

test("builds the OPT per client: none for plain DNS, padding to 468-byte blocks when asked", () => {
  const message = query("a.test");
  const body = answer(message, { answers: [{ type: TYPE.A, data: "192.0.2.1" }] });
  assert.equal(respond(body, { edns: false }), body);
  const edns = parse(respond(body, { edns: true, dnssecOk: true, padding: false }, 0, [Uint8Array.from([0, 15, 0, 2, 0, 22])]));
  assert.equal(edns.counts[3], 1);
  assert.equal(edns.opt.dnssecOk, true);
  assert.deepEqual(edns.opt.options, [{ code: 15, length: 2 }]);
  const padded = respond(body, { edns: true, dnssecOk: false, padding: true });
  assert.equal(padded.length % 468, 0);
  assert.equal(parse(padded).opt.options.at(-1).code, 12);
  const huge = new Uint8Array(65530);
  huge.set(body);
  assert.equal(respond(huge, { edns: true }), huge);
});

test("never throws on corrupted or truncated packets", () => {
  let seed = 0x5eed;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const message = query("www.site.test", TYPE.A, { edns: true, dnssecOk: true });
  const samples = [
    answer(message, { answers: [{ type: TYPE.CNAME, data: "edge.cdn-tracker.example" }, { name: "edge.cdn-tracker.example", type: TYPE.A, data: "192.0.2.1" }] }),
    answer(message, { rcode: 3, authority: [{ type: TYPE.SOA, ttl: 60, minimum: 60, name: "test" }] }),
    answer(message, { rcode: 2, ede: 22 })
  ];
  for (let round = 0; round < 4000; round += 1) {
    const sample = samples[round % samples.length];
    let packet = sample.slice();
    for (let flips = 1 + Math.floor(random() * 4); flips > 0; flips -= 1) packet[Math.floor(random() * packet.length)] = Math.floor(random() * 256);
    if (random() < 0.3) packet = packet.slice(0, Math.floor(random() * packet.length));
    const read = readQuestion(packet);
    cnameTargets(packet);
    minimumTtl(packet);
    decrementTtl(packet.slice(), 5);
    boostTtl(packet.slice(), 60);
    extendedRcode(packet);
    edeOptions(packet);
    withoutOpt(packet);
    answersQuery(message, packet);
    if (read) {
      normalizeQuery(packet, read);
      blockedResponse(packet, read, 60);
      servfail(packet, read);
    }
  }
  const q = query("example.com", TYPE.A);
  const misplacedOpt = Uint8Array.from([...q.subarray(0, 6), 0, 1, 0, 0, 0, 0, ...q.subarray(12), 0, 0, 41, 4, 208, 0, 0, 0, 0, 0, 0]);
  const kept = withoutOpt(misplacedOpt);
  assert.equal(new DataView(kept.buffer).getUint16(10), 0);
  const badOwner = Uint8Array.from([...q.subarray(0, 6), 0, 2, 0, 0, 0, 0, ...q.subarray(12), 0x80, ...new Array(20).fill(0)]);
  assert.deepEqual(cnameTargets(badOwner), []);
});
