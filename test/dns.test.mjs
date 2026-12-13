import test from "node:test";
import assert from "node:assert/strict";
import {
  readQuestion,
  blockedResponse,
  normalizeQuery,
  cnameTargets,
  minimumTtl,
  decrementTtl,
  boostTtl,
  answersQuery,
  withoutOpt,
  prepareAnswer,
  extendedRcode,
  edeOptions,
  servfail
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
  assert.deepEqual(blockedA.answers, [{ name: "ads.example", type: TYPE.A, ttl: 60, data: "0.0.0.0" }]);

  const aaaa = query("ads.example", TYPE.AAAA);
  assert.deepEqual(parse(blockedResponse(aaaa, question(aaaa), 60)).answers[0].data, new Array(16).fill(0));

  for (const type of [TYPE.HTTPS, TYPE.TXT, TYPE.CNAME]) {
    const other = query("ads.example", type);
    const blocked = parse(blockedResponse(other, question(other), 60));
    assert.equal(blocked.rcode, 0);
    assert.equal(blocked.answers.length, 0);
    assert.equal(blocked.authority[0].type, TYPE.SOA);
  }
});

test("follows CNAME and DNAME targets through compression pointers", () => {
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

  const dnameReply = answer(message, {
    answers: [
      { name: "site.test", type: TYPE.DNAME, data: "cdn-tracker.example", ttl: 30 },
      { type: TYPE.A, data: "192.0.2.1", ttl: 30 }
    ]
  });
  assert.deepEqual(cnameTargets(dnameReply), ["cdn-tracker.example"]);
  const prepared = prepareAnswer(dnameReply, 60, 3600);
  assert.deepEqual(prepared.targets, ["cdn-tracker.example"]);
  assert.equal(prepared.life, 60);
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
    prepareAnswer(packet, 60, 3600);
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
