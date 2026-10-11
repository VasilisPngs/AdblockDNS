import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

export const TYPE = { A: 1, NS: 2, CNAME: 5, SOA: 6, TXT: 16, AAAA: 28, OPT: 41, HTTPS: 65 };
export const RESOLVER = "https://cloudflare-dns.com/dns-query";
export const TOKEN = "0123456789abcdef0123456789abcdef";

const encodeName = (name) => [...name.split(".").filter(Boolean).flatMap((label) => [label.length, ...Buffer.from(label)]), 0];
const u16 = (value) => [(value >> 8) & 0xff, value & 0xff];
const u32 = (value) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

function optRecord({ version = 0, dnssecOk = false, extended = 0, options = [] }) {
  const data = options.flatMap((option) => [...u16(option.code), ...u16(option.data.length), ...option.data]);
  return [0, ...u16(TYPE.OPT), ...u16(1232), extended, version, ...u16(dnssecOk ? 0x8000 : 0), ...u16(data.length), ...data];
}

export function query(name, type = TYPE.A, { id = 0x1234, edns = false, dnssecOk = false, checkingDisabled = false, padding = false, version = 0, questions = 1 } = {}) {
  const options = padding ? [{ code: 12, data: new Array(8).fill(0) }] : [];
  return Uint8Array.from([
    ...u16(id),
    0x01,
    checkingDisabled ? 0x10 : 0,
    ...u16(questions),
    0, 0, 0, 0,
    ...u16(edns ? 1 : 0),
    ...encodeName(name),
    ...u16(type),
    ...u16(1),
    ...(edns ? optRecord({ version, dnssecOk, options }) : [])
  ]);
}

function rdata(record) {
  if (record.raw) return [...record.raw];
  if (record.type === TYPE.A) return record.data.split(".").map(Number);
  if (record.type === TYPE.AAAA) return new Array(15).fill(0).concat(1);
  if (record.type === TYPE.CNAME) return encodeName(record.data);
  if (record.type === TYPE.SOA) return [0, 0, ...u32(1), ...u32(3600), ...u32(600), ...u32(86400), ...u32(record.minimum ?? 300)];
  return [...Buffer.from(String(record.data || ""))];
}

function encodeRecord(record) {
  const owner = record.name ? encodeName(record.name) : [0xc0, 0x0c];
  const data = rdata(record);
  return [...owner, ...u16(record.type), ...u16(1), ...u32(record.ttl ?? 300), ...u16(data.length), ...data];
}

export function answer(message, { rcode = 0, answers = [], authority = [], additional = [], id, ede } = {}) {
  const asked = parse(message);
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  let end = 12;
  while (message[end] !== 0) end += message[end] + 1;
  end += 5;
  const withOpt = view.getUint16(10) > 0;
  const options = ede ? [{ code: 15, data: [...u16(ede), ...Buffer.from("upstream")] }] : [];
  return Uint8Array.from([
    ...u16(id ?? asked.id),
    0x80 | (message[2] & 0x79),
    0x80 | rcode,
    0, 1,
    ...u16(answers.length),
    ...u16(authority.length),
    ...u16(additional.length + (withOpt ? 1 : 0)),
    ...message.subarray(12, end),
    ...answers.flatMap(encodeRecord),
    ...authority.flatMap(encodeRecord),
    ...additional.flatMap(encodeRecord),
    ...(withOpt ? optRecord({ dnssecOk: asked.opt?.dnssecOk, options }) : [])
  ]);
}

function readName(bytes, start) {
  const labels = [];
  let offset = start;
  let end = -1;
  for (let jumps = 0; jumps < 20; ) {
    const length = bytes[offset];
    if (length === 0) {
      if (end < 0) end = offset + 1;
      return { name: labels.join("."), end };
    }
    if ((length & 0xc0) === 0xc0) {
      if (end < 0) end = offset + 2;
      offset = ((length & 0x3f) << 8) | bytes[offset + 1];
      jumps += 1;
      continue;
    }
    labels.push(Buffer.from(bytes.subarray(offset + 1, offset + 1 + length)).toString("latin1"));
    offset += length + 1;
  }
  throw new Error("name loop");
}

export function parse(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const counts = [4, 6, 8, 10].map((at) => view.getUint16(at));
  const question = readName(bytes, 12);
  let offset = question.end + 4;
  const sections = [[], [], []];
  let opt = null;
  for (const [index, count] of counts.slice(1).entries()) {
    for (let n = 0; n < count; n += 1) {
      const owner = readName(bytes, offset);
      offset = owner.end;
      const type = view.getUint16(offset);
      const ttl = view.getUint32(offset + 4);
      const length = view.getUint16(offset + 8);
      const start = offset + 10;
      offset = start + length;
      if (type === TYPE.OPT) {
        const options = [];
        for (let cursor = start; cursor + 4 <= offset; cursor += 4 + view.getUint16(cursor + 2)) {
          options.push({ code: view.getUint16(cursor), length: view.getUint16(cursor + 2) });
        }
        opt = { udp: view.getUint16(start - 8), extended: bytes[start - 6], version: bytes[start - 5], dnssecOk: (view.getUint16(start - 4) & 0x8000) !== 0, options };
        continue;
      }
      let data = null;
      if (type === TYPE.A) data = [...bytes.subarray(start, offset)].join(".");
      else if (type === TYPE.AAAA) data = [...bytes.subarray(start, offset)];
      else if (type === TYPE.CNAME) data = readName(bytes, start).name;
      else if (type === TYPE.SOA) data = { minimum: view.getUint32(offset - 4) };
      sections[index].push({ name: owner.name, type, ttl, data });
    }
  }
  return {
    id: view.getUint16(0),
    qr: (bytes[2] & 0x80) !== 0,
    opcode: (bytes[2] >> 3) & 0x0f,
    rd: (bytes[2] & 0x01) !== 0,
    ra: (bytes[3] & 0x80) !== 0,
    rcode: bytes[3] & 0x0f,
    counts,
    question: { name: question.name, type: view.getUint16(question.end), class: view.getUint16(question.end + 2) },
    answers: sections[0],
    authority: sections[1],
    additional: sections[2],
    opt
  };
}

export function database() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).sort()) db.exec(readFileSync(new URL(file, dir), "utf8"));
  const statement = (sql, params = []) => ({
    bind: (...values) => statement(sql, values),
    first: async (column) => {
      const row = db.prepare(sql).get(...params);
      if (row === undefined) return null;
      return column ? row[column] : { ...row };
    },
    all: async () => ({ success: true, results: db.prepare(sql).all(...params).map((row) => ({ ...row })) }),
    run: async () => {
      const info = db.prepare(sql).run(...params);
      return { success: true, meta: { changes: info.changes } };
    }
  });
  return {
    sqlite: db,
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const item of statements) results.push(await item.all());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

export function brokenDatabase() {
  const fail = async () => {
    throw new Error("D1_ERROR: unavailable");
  };
  const statement = { bind: () => statement, first: fail, all: fail, run: fail };
  return { prepare: () => statement, batch: fail };
}

export function context() {
  const pending = [];
  return {
    waitUntil: (promise) => pending.push(promise),
    passThroughOnException: () => {},
    settle: async () => {
      while (pending.length) await Promise.allSettled(pending.splice(0));
    }
  };
}

export function environment(overrides = {}) {
  const DB = overrides.DB || database();
  if (DB.sqlite) DB.sqlite.prepare("INSERT OR IGNORE INTO devices (token, name, created_at) VALUES (?1, 'Phone', 0)").run(TOKEN);
  return { DB, ASSETS: { fetch: async () => new Response("asset") }, ACCESS_TEAM_DOMAIN: "team.example", ACCESS_AUD: "aud-1", ...overrides };
}

export function network(routes) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push(request.clone());
    for (const [match, respond] of routes) {
      if (typeof match === "string" ? request.url === match : match.test(request.url)) return respond(request);
    }
    throw new Error(`unexpected fetch ${request.url}`);
  };
  return calls;
}

export function resolver(zone) {
  const handled = [];
  const handle = async (request) => {
    const message = new Uint8Array(await request.arrayBuffer());
    const asked = parse(message);
    handled.push(asked);
    const entry = zone[`${asked.question.name}|${asked.question.type}`] ?? zone[asked.question.name];
    const reply = typeof entry === "function" ? await entry(message, asked) : entry;
    if (reply instanceof Response) return reply;
    return dnsReply(message, reply ?? { rcode: 3, authority: [{ type: TYPE.SOA, ttl: 300, minimum: 120, name: "test" }] });
  };
  return { handle, handled };
}

export const dnsReply = (message, reply) => new Response(answer(message, reply), { headers: { "content-type": "application/dns-message" } });

export async function ask(worker, env, message, { token = TOKEN, method = "POST", ctx = context() } = {}) {
  const url = `https://adblock.example/dns-query/${token}`;
  const request =
    method === "GET"
      ? new Request(`${url}?dns=${Buffer.from(message).toString("base64url")}`)
      : new Request(url, { method, body: message, headers: { "content-type": "application/dns-message" } });
  const response = await worker.fetch(request, env, ctx);
  await ctx.settle();
  const body = new Uint8Array(await response.arrayBuffer());
  const isDns = response.headers.get("content-type") === "application/dns-message";
  return { response, body, dns: isDns ? parse(body) : null, json: isDns ? null : JSON.parse(new TextDecoder().decode(body)) };
}

export async function api(worker, env, path, { method = "GET", body, ctx = context(), host = "localhost", headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }
  const response = await worker.fetch(new Request(`https://${host}${path}`, init), env, ctx);
  await ctx.settle();
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, headers: response.headers, json, text };
}
