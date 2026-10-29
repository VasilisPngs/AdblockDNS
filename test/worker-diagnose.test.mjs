import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TOKEN, environment, api } from "./helpers.mjs";

function model(replies) {
  const calls = [];
  return {
    calls,
    run: async (name, input) => {
      calls.push({ name, input });
      return { choices: [{ message: { role: "assistant", content: replies.shift() } }] };
    }
  };
}

function seed(env) {
  const now = Date.now();
  const insert = env.DB.sqlite.prepare("INSERT INTO queries (id, at, token, name, type, action, source, rule) VALUES (?1, ?2, ?3, ?4, 'A', ?5, ?6, NULL)");
  insert.run(1, now - 20 * 60000, TOKEN, "old-cdn.test", "block", "list");
  insert.run(2, now - 60000, TOKEN, "cdn.bank.test", "block", "list");
  insert.run(3, now - 50000, TOKEN, "cdn.bank.test", "block", "list");
  insert.run(4, now - 40000, TOKEN, "ads.tracker.test", "block", "list");
  insert.run(5, now - 30000, TOKEN, "www.bank.test", "allow", "none");
  insert.run(6, now - 20000, "other", "elsewhere.test", "block", "list");
}

const post = (env, body) => api(worker, env, "/api/diagnose", { method: "POST", body });

test("names the blocked domains of the last five minutes that most likely broke an app", async () => {
  const AI = model([
    JSON.stringify({ likely: [{ name: "CDN.bank.test", reason: "The bank's site loads its pages from this host." }, { name: "invented.test", reason: "Not blocked." }, { name: "ads.tracker.test", reason: "x".repeat(200) }] })
  ]);
  const env = environment({ AI });
  seed(env);
  const response = await post(env, { device: 0 });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { blocked: 2, likely: [{ name: "cdn.bank.test", reason: "The bank's site loads its pages from this host." }] });
  const facts = JSON.parse(AI.calls[0].input.messages[0].content.split("\n\n")[1]);
  assert.deepEqual(facts, { blocked: [{ name: "cdn.bank.test", hits: 2 }, { name: "ads.tracker.test", hits: 1 }], allowed: [{ name: "www.bank.test", hits: 1 }] });
});

test("asks the model nothing when nothing was blocked, needs the query log and rejects unusable replies", async () => {
  const quiet = environment({ AI: model([]) });
  assert.deepEqual((await post(quiet, { device: 0 })).json, { blocked: 0, likely: [] });
  assert.equal(quiet.AI.calls.length, 0);
  assert.equal((await post(quiet, { device: "phone" })).status, 400);
  const off = environment({ AI: model([]) });
  off.DB.sqlite.exec("UPDATE settings SET log_enabled = 0");
  assert.equal((await post(off, { device: 0 })).status, 409);
  const broken = environment({ AI: model(["no json here"]) });
  seed(broken);
  assert.equal((await post(broken, { device: 0 })).status, 503);
});
