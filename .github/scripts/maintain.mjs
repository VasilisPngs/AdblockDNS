import { appendFileSync, copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const ISSUE_TITLE = "Maintenance alert";
const REPO_BY_PKG = { adblockdns: "AdblockDNS", gymtracker: "GymTracker", news: "News" };
const FIXTURE_FILES = ["blocklist.txt", "blocklist-meta.json", "state-snapshot.json"];
const ACTIONS_TO_CHECK = ["actions/checkout", "actions/setup-node", "actions/cache", "actions/upload-artifact"];
const CI_TOOLS_TO_CHECK = [
  "eslint",
  "@eslint/js",
  "globals",
  "css-tree",
  "@mdn/browser-compat-data",
  "playwright-core"
];

const alerts = [];
const hardFailures = [];
const notes = [];

const isStable = (v) => /^\d+\.\d+\.\d+$/.test(String(v || ""));
const majorOf = (v) => Number(String(v).split(".")[0]);
function semverGt(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

function writeSummary(lines) {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  appendFileSync(path, `${lines.join("\n")}\n\n`);
}

function run(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    env: { ...process.env, ...options.env }
  });
  return res;
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers: { "user-agent": "VasilisPngs-ci", ...headers }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function npmLatest(pkg) {
  const data = await fetchJson(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`);
  return isStable(data.version) ? data.version : null;
}

async function nodeLatestLts() {
  const list = await fetchJson("https://nodejs.org/dist/index.json");
  const entry = list.find((item) => item.lts && /^v\d+\.\d+\.\d+$/.test(item.version));
  return entry ? { version: entry.version.slice(1), major: majorOf(entry.version.slice(1)) } : null;
}

async function githubLatestMajor(repo) {
  const headers = { accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const data = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`, headers);
  const match = String(data.tag_name || "").match(/^v(\d+)/);
  return match ? Number(match[1]) : null;
}

function readWorkerdCompat() {
  try {
    const req = createRequire(join(ROOT, "package.json"));
    const workerd = req("workerd");
    return /^\d{4}-\d{2}-\d{2}$/.test(workerd.compatibilityDate || "") ? workerd.compatibilityDate : null;
  } catch {
    return null;
  }
}

function runWranglerDryRun() {
  const hasFixtures = existsSync(join(ROOT, "test/fixtures/blocklist.txt"));
  const copied = [];
  try {
    if (hasFixtures) {
      for (const f of FIXTURE_FILES) {
        const dst = join(ROOT, "src", f);
        if (!existsSync(dst)) {
          copyFileSync(join(ROOT, "test/fixtures", f), dst);
          copied.push(dst);
        }
      }
    }
    rmSync("/tmp/maintain-bundle", { recursive: true, force: true });
    return run("npx", ["wrangler", "deploy", "--dry-run", "--outdir=/tmp/maintain-bundle"]);
  } finally {
    for (const dst of copied) rmSync(dst, { force: true });
    rmSync("/tmp/maintain-bundle", { recursive: true, force: true });
  }
}

function runVerificationSuite() {
  const steps = [
    ["npm test", () => run("npm", ["test"])],
    ["wrangler deploy --dry-run", () => runWranglerDryRun()],
    ["static & strict parity audit", () => run(process.execPath, [".github/scripts/audit.mjs", "--strict-parity"])],
    ["headless Chrome audit", () => run(process.execPath, [".github/scripts/browser-audit.mjs"])]
  ];
  const failed = [];
  for (const [label, fn] of steps) {
    console.log(`\n=== Maintenance verify: ${label} ===`);
    const res = fn();
    if (res.status !== 0) failed.push(label);
  }
  return failed;
}

function readPinnedWorkflowPackages() {
  const pinned = new Map();
  for (const wf of [".github/workflows/verify.yml", ".github/workflows/maintenance.yml"]) {
    const file = join(ROOT, wf);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const pkg of CI_TOOLS_TO_CHECK) {
      const escaped = pkg.replace("/", "\\/");
      const m = text.match(new RegExp(`(?:^|\\s)${escaped}@(\\d+\\.\\d+\\.\\d+)(?:\\s|$)`, "m"));
      if (m) pinned.set(pkg, m[1]);
    }
  }
  return pinned;
}

function readPinnedActionMajors() {
  const pinned = new Map();
  for (const wf of [".github/workflows/verify.yml", ".github/workflows/maintenance.yml"]) {
    const file = join(ROOT, wf);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const action of ACTIONS_TO_CHECK) {
      const m = text.match(new RegExp(`uses:\\s*${action.replace("/", "\\/")}@v(\\d+)`));
      if (m) {
        const cur = pinned.get(action);
        pinned.set(action, cur === undefined ? Number(m[1]) : Math.min(cur, Number(m[1])));
      }
    }
  }
  return pinned;
}

async function checkLiveEndpoint(url) {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
    if (res.status >= 500 || res.status === 404) {
      const msg = `Live Worker ${url} returned HTTP ${res.status}`;
      alerts.push(msg);
      hardFailures.push(msg);
      return `FAIL (HTTP ${res.status})`;
    }
    return `OK (HTTP ${res.status})`;
  } catch (error) {
    const msg = `Live Worker ${url} unreachable: ${error.message}`;
    alerts.push(msg);
    hardFailures.push(msg);
    return `FAIL (${error.message})`;
  }
}

async function checkStaleBranches() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) return "SKIP (no GitHub context)";
  const branches = await fetchJson(`https://api.github.com/repos/${repo}/branches?per_page=100`, {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`
  });
  const stale = branches.map((b) => b.name).filter((name) => name !== "main");
  if (stale.length > 0) {
    alerts.push(`Stale remote branch(es) found: ${stale.join(", ")}`);
    return `WARN (${stale.join(", ")})`;
  }
  return "OK (main only)";
}

async function syncIssue(currentRepo) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!process.env.GITHUB_ACTIONS || !repo || !token) return;
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "user-agent": "VasilisPngs-ci"
  };
  const issues = await fetchJson(`https://api.github.com/repos/${repo}/issues?state=open&per_page=100`, headers);
  const existing = issues.find((item) => !item.pull_request && item.title === ISSUE_TITLE);
  const runUrl = process.env.GITHUB_RUN_ID ? `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";

  if (alerts.length === 0) {
    if (!existing) return;
    await fetch(`https://api.github.com/repos/${repo}/issues/${existing.number}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ body: `All daily maintenance checks are green again.${runUrl ? ` ([Run](${runUrl}))` : ""}` })
    });
    await fetch(`https://api.github.com/repos/${repo}/issues/${existing.number}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ state: "closed", state_reason: "completed" })
    });
    return;
  }

  const body = [
    `Automated daily maintenance for **${currentRepo}** found items needing attention:`,
    "",
    ...alerts.map((item) => `- ${item}`),
    "",
    runUrl ? `Latest run: ${runUrl}` : ""
  ]
    .filter(Boolean)
    .join("\n");

  if (existing) {
    if (existing.body !== body) {
      await fetch(`https://api.github.com/repos/${repo}/issues/${existing.number}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body })
      });
    }
  } else {
    await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: ISSUE_TITLE, body })
    });
  }
}

const CF_LIMITS = {
  workerReqs: 100000,
  d1Reads: 5000000,
  d1Writes: 100000,
  d1StorageBytes: 500 * 1000 * 1000,
  aiNeurons: 10000,
  buildMinutes: 3000,
  obsBytes: 500 * 1000 * 1000
};

const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
const fmtPct = (v, max) => `${((Number(v || 0) / max) * 100).toFixed(1)}%`;
const fmtMs = (us) => `${((Number(us) || 0) / 1000).toFixed(2)} ms`;
const fmtMb = (bytes) => `${((Number(bytes) || 0) / 1e6).toFixed(2)} MB`;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function cfRest(path, options = {}) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const headers = {
    authorization: `Bearer ${token}`,
    "user-agent": "VasilisPngs-ci",
    ...(options.body ? { "content-type": "application/json" } : {})
  };
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false) {
    const detail = data?.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`${path}: ${detail}`);
  }
  return data.result;
}

async function cfGraphql(query, variables) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "VasilisPngs-ci"
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || (data.errors && data.errors.length > 0)) {
    const detail = data?.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`GraphQL: ${detail}`);
  }
  return data.data?.viewer?.accounts?.[0] || null;
}

async function checkCloudflareTelemetry(wrangler) {
  const acct = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!acct || !token) return { status: "SKIP (no Cloudflare secrets)", rows: [] };

  const workerName = wrangler.name;
  const dbId = wrangler.d1_databases?.[0]?.database_id || null;
  const hasCrons = Boolean(wrangler.triggers?.crons?.length);
  const hasDo = Boolean(wrangler.durable_objects?.bindings?.length);
  const hasAi = Boolean(wrangler.ai?.binding);

  const nowMs = Date.now();
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const yesterdayStr = new Date(nowMs - 86400000).toISOString().slice(0, 10);
  const monthStartStr = `${todayStr.slice(0, 7)}-01`;
  const startIso = `${yesterdayStr}T00:00:00Z`;
  const endIso = `${yesterdayStr}T23:59:59Z`;

  const gqlQuery = `query($acct: String!, $script: String!, $day: Date!, $start: Time!, $end: Time!, $mstart: Date!, $today: Date!) {
    viewer {
      accounts(filter: { accountTag: $acct }) {
        workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $start, datetime_leq: $end }) {
          dimensions { scriptName status }
          sum { requests errors }
          quantiles { cpuTimeP50 cpuTimeP99 }
          max { cpuTime }
        }
        workersInvocationsScheduled(limit: 1000, filter: { scriptName: $script, datetime_geq: $start, datetime_leq: $end }) {
          status
          cpuTimeUs
        }
        d1AnalyticsAdaptiveGroups(limit: 100, filter: { date: $day }) {
          dimensions { databaseId }
          sum { readQueries writeQueries rowsRead rowsWritten }
        }
        durableObjectsInvocationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $start, datetime_leq: $end }) {
          dimensions { scriptName status }
          sum { requests errors }
        }
        aiInferenceAdaptiveGroups(limit: 100, filter: { datetime_geq: $start, datetime_leq: $end }) {
          dimensions { modelId }
          sum { totalNeurons }
        }
        workersBuildsBuildMinutesAdaptiveGroups(limit: 50, filter: { date_geq: $mstart, date_leq: $today }) {
          sum { buildMinutes }
        }
      }
    }
  }`;

  const rows = [];
  let cfErrors = 0;
  const recordErr = (label, err) => {
    cfErrors += 1;
    const msg = `Cloudflare ${label} check failed: ${err.message}`;
    alerts.push(msg);
    rows.push(`| ${label} | FAIL (${err.message}) |`);
  };

  const [gqlRes, scriptsRes, settingsRes, dbsRes, obsLimitRes, obsUsageRes, issuesRes, migRes] = await Promise.allSettled([
    cfGraphql(gqlQuery, {
      acct,
      script: workerName,
      day: yesterdayStr,
      start: startIso,
      end: endIso,
      mstart: monthStartStr,
      today: todayStr
    }),
    cfRest(`/accounts/${acct}/workers/scripts`),
    cfRest(`/accounts/${acct}/workers/scripts/${workerName}/settings`),
    cfRest(`/accounts/${acct}/d1/database?per_page=50`),
    cfRest(`/accounts/${acct}/observability/usage/limit`),
    cfRest(`/accounts/${acct}/workers/observability/usage?from=${nowMs - 86400000}&to=${nowMs}`),
    cfRest(`/accounts/${acct}/workers/observability/issues?service=${encodeURIComponent(workerName)}&status=active&perPage=50`),
    dbId
      ? cfRest(`/accounts/${acct}/d1/database/${dbId}/query`, {
          method: "POST",
          body: { sql: "SELECT name FROM d1_migrations ORDER BY id" }
        })
      : Promise.resolve(null)
  ]);

  if (gqlRes.status === "fulfilled" && gqlRes.value) {
    const g = gqlRes.value;
    const inv = g.workersInvocationsAdaptive || [];
    const acctReqs = inv.reduce((sum, r) => sum + (r.sum?.requests || 0), 0);
    const mine = inv.filter((r) => r.dimensions?.scriptName === workerName);
    const myReqs = mine.reduce((sum, r) => sum + (r.sum?.requests || 0), 0);
    const myErrs = mine.reduce((sum, r) => sum + (r.sum?.errors || 0), 0);
    const myExc = mine.filter((r) => r.dimensions?.status === "exceededCpu").reduce((sum, r) => sum + (r.sum?.requests || 0), 0);
    const okRow = mine.find((r) => r.dimensions?.status === "success") || mine[0];
    const maxCpu = mine.reduce((m, r) => Math.max(m, r.max?.cpuTime || 0), 0);

    rows.push(
      `| Worker (${yesterdayStr} UTC) | ${fmtInt(myReqs)} reqs (account: ${fmtInt(acctReqs)} / ${fmtPct(acctReqs, CF_LIMITS.workerReqs)}), errors: ${myErrs}, exceededCpu: ${myExc}, CPU p50 ${fmtMs(okRow?.quantiles?.cpuTimeP50)} / p99 ${fmtMs(okRow?.quantiles?.cpuTimeP99)} / max ${fmtMs(maxCpu)} |`
    );
    if (myErrs > 0) alerts.push(`Cloudflare Worker "${workerName}" had ${myErrs} error(s) on ${yesterdayStr}`);
    if (myExc > 0) alerts.push(`Cloudflare Worker "${workerName}" hit exceededCpu ${myExc} time(s) on ${yesterdayStr}`);
    if (acctReqs > CF_LIMITS.workerReqs * 0.8) {
      alerts.push(`Cloudflare account Workers requests reached ${fmtInt(acctReqs)} (${fmtPct(acctReqs, CF_LIMITS.workerReqs)} of 100k Free limit) on ${yesterdayStr}`);
    }

    if (hasCrons) {
      const crons = g.workersInvocationsScheduled || [];
      const okCrons = crons.filter((c) => c.status === "success" || c.status === "ok").length;
      const failCrons = crons.length - okCrons;
      const cpus = crons.map((c) => c.cpuTimeUs || 0).sort((a, b) => a - b);
      rows.push(
        `| Crons (${yesterdayStr} UTC) | ${okCrons}/${crons.length} ok, ${failCrons} failed, CPU p50 ${fmtMs(percentile(cpus, 0.5))} / p99 ${fmtMs(percentile(cpus, 0.99))} / max ${fmtMs(cpus.at(-1))} |`
      );
      if (failCrons > 0) alerts.push(`Cloudflare Worker "${workerName}" had ${failCrons} failed cron run(s) on ${yesterdayStr}`);
      if (crons.length === 0) alerts.push(`Cloudflare Worker "${workerName}" recorded 0 cron runs on ${yesterdayStr}`);
    }

    if (hasDo) {
      const dos = (g.durableObjectsInvocationsAdaptiveGroups || []).filter((r) => r.dimensions?.scriptName === workerName);
      const doReqs = dos.reduce((sum, r) => sum + (r.sum?.requests || 0), 0);
      const doErrs = dos.reduce((sum, r) => sum + (r.sum?.errors || 0), 0);
      rows.push(`| Durable Objects (${yesterdayStr} UTC) | ${fmtInt(doReqs)} reqs, ${doErrs} errors |`);
      if (doErrs > 0) alerts.push(`Cloudflare Durable Objects for "${workerName}" had ${doErrs} error(s) on ${yesterdayStr}`);
    }

    const d1All = g.d1AnalyticsAdaptiveGroups || [];
    const acctReads = d1All.reduce((sum, r) => sum + (r.sum?.rowsRead || 0), 0);
    const acctWrites = d1All.reduce((sum, r) => sum + (r.sum?.rowsWritten || 0), 0);
    const myD1 = d1All.find((r) => r.dimensions?.databaseId === dbId)?.sum || { rowsRead: 0, rowsWritten: 0 };
    rows.push(
      `| D1 Reads / Writes (${yesterdayStr} UTC) | DB: ${fmtInt(myD1.rowsRead)} R / ${fmtInt(myD1.rowsWritten)} W (account: ${fmtInt(acctReads)} R ${fmtPct(acctReads, CF_LIMITS.d1Reads)} / ${fmtInt(acctWrites)} W ${fmtPct(acctWrites, CF_LIMITS.d1Writes)}) |`
    );
    if (acctReads > CF_LIMITS.d1Reads * 0.8) {
      alerts.push(`Cloudflare D1 daily rows read reached ${fmtInt(acctReads)} (${fmtPct(acctReads, CF_LIMITS.d1Reads)} of 5M Free limit)`);
    }
    if (acctWrites > CF_LIMITS.d1Writes * 0.8) {
      alerts.push(`Cloudflare D1 daily rows written reached ${fmtInt(acctWrites)} (${fmtPct(acctWrites, CF_LIMITS.d1Writes)} of 100k Free limit)`);
    }

    if (hasAi) {
      const neurons = (g.aiInferenceAdaptiveGroups || []).reduce((sum, r) => sum + (r.sum?.totalNeurons || 0), 0);
      rows.push(`| Workers AI (${yesterdayStr} UTC) | ${neurons.toFixed(2)} neurons (${fmtPct(neurons, CF_LIMITS.aiNeurons)} of 10k Free limit) |`);
      if (neurons > CF_LIMITS.aiNeurons * 0.8) {
        alerts.push(`Cloudflare Workers AI neurons reached ${neurons.toFixed(1)} (${fmtPct(neurons, CF_LIMITS.aiNeurons)} of 10k Free limit)`);
      }
    }

    const buildMins = (g.workersBuildsBuildMinutesAdaptiveGroups || []).reduce((sum, r) => sum + (r.sum?.buildMinutes || 0), 0);
    rows.push(`| Workers Builds (${monthStartStr.slice(0, 7)}) | ${buildMins.toFixed(1)} min (${fmtPct(buildMins, CF_LIMITS.buildMinutes)} of 3,000 min/mo) |`);
    if (buildMins > CF_LIMITS.buildMinutes * 0.8) {
      alerts.push(`Cloudflare Workers Builds reached ${buildMins.toFixed(1)} min (${fmtPct(buildMins, CF_LIMITS.buildMinutes)} of 3,000 min Free limit)`);
    }
  } else {
    recordErr("GraphQL Analytics", gqlRes.reason || new Error("empty account response"));
  }

  if (dbsRes.status === "fulfilled" && Array.isArray(dbsRes.value)) {
    const totalStorage = dbsRes.value.reduce((sum, d) => sum + (d.file_size || 0), 0);
    const myDb = dbsRes.value.find((d) => d.uuid === dbId);
    rows.push(
      `| D1 Storage | DB: ${fmtMb(myDb?.file_size)} · account: ${fmtMb(totalStorage)} (${fmtPct(totalStorage, CF_LIMITS.d1StorageBytes)} of 500 MB) |`
    );
    if (totalStorage > CF_LIMITS.d1StorageBytes * 0.8) {
      alerts.push(`Cloudflare D1 storage reached ${fmtMb(totalStorage)} (${fmtPct(totalStorage, CF_LIMITS.d1StorageBytes)} of 500 MB Free limit)`);
    }
  } else {
    recordErr("D1 Storage", dbsRes.reason || new Error("unexpected response"));
  }

  if (dbId) {
    const migDir = join(ROOT, "migrations");
    const localMigs = existsSync(migDir) ? readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort() : [];
    if (migRes.status === "fulfilled" && Array.isArray(migRes.value)) {
      const applied = new Set((migRes.value[0]?.results || []).map((r) => r.name));
      const pending = localMigs.filter((name) => !applied.has(name));
      rows.push(`| D1 Migrations | ${applied.size}/${localMigs.length} applied${pending.length ? ` (missing: ${pending.join(", ")})` : ""} |`);
      if (pending.length > 0) alerts.push(`Unapplied D1 migration(s) on "${workerName}": ${pending.join(", ")}`);
    } else {
      recordErr("D1 Migrations", migRes.reason || new Error("query failed"));
    }
  }

  if (settingsRes.status === "fulfilled" && settingsRes.value) {
    const s = settingsRes.value;
    const issuesOn = s.observability?.issues?.enabled === true;
    rows.push(`| Worker Live Settings | compat: ${s.compatibility_date || "unknown"}, issues: ${issuesOn ? "enabled" : "disabled"} |`);
    if (!issuesOn) alerts.push(`Cloudflare Worker "${workerName}" has observability.issues disabled in production`);
  } else {
    recordErr("Worker Settings", settingsRes.reason || new Error("settings unavailable"));
  }

  if (scriptsRes.status === "fulfilled" && Array.isArray(scriptsRes.value)) {
    const tag = scriptsRes.value.find((s) => s.id === workerName)?.tag;
    if (tag) {
      try {
        const builds = await cfRest(`/accounts/${acct}/builds/workers/${tag}/builds?per_page=1`);
        const latest = builds?.[0];
        if (latest) {
          rows.push(`| Latest Workers Build | ${latest.build_outcome || latest.status} (${(latest.created_on || "").slice(0, 16)}Z) |`);
          if (latest.status === "stopped" && latest.build_outcome === "failure") {
            alerts.push(`Latest Cloudflare Workers Build for "${workerName}" failed (${latest.build_uuid})`);
          }
        }
      } catch (err) {
        recordErr("Latest Workers Build", err);
      }
    }
  } else {
    recordErr("Workers Scripts", scriptsRes.reason || new Error("list failed"));
  }

  if (obsLimitRes.status === "fulfilled" && obsUsageRes.status === "fulfilled") {
    const limitStatus = obsLimitRes.value?.status || "unknown";
    const limitBytes = obsLimitRes.value?.limit?.daily || CF_LIMITS.obsBytes;
    const obsBytes = (obsUsageRes.value?.breakdown || []).reduce((sum, b) => sum + (b.eventSize || 0), 0);
    rows.push(`| Observability (24h) | ${fmtMb(obsBytes)} (${fmtPct(obsBytes, limitBytes)} of ${fmtMb(limitBytes)}), status: ${limitStatus} |`);
    if (limitStatus !== "normal" || obsBytes > limitBytes * 0.8) {
      alerts.push(`Cloudflare Observability ingestion at ${fmtMb(obsBytes)} (${fmtPct(obsBytes, limitBytes)}, status: ${limitStatus})`);
    }
  } else {
    recordErr("Observability Usage", obsLimitRes.reason || obsUsageRes.reason || new Error("unavailable"));
  }

  if (issuesRes.status === "fulfilled" && Array.isArray(issuesRes.value)) {
    const recentCutoff = nowMs - 86400000;
    const byType = new Map();
    let recurringNonLog = 0;
    let recentLogOcc = 0;
    for (const issue of issuesRes.value) {
      const kind = issue.type || "unknown";
      const cur = byType.get(kind) || { issues: 0, occurrences: 0 };
      cur.issues += 1;
      cur.occurrences += issue.count || 0;
      byType.set(kind, cur);
      if ((issue.lastObserved || 0) >= recentCutoff) {
        if (kind === "log") recentLogOcc += issue.count || 0;
        else if ((issue.count || 0) >= 5) recurringNonLog += 1;
      }
    }
    const breakdown = [...byType.entries()].map(([k, v]) => `${k}: ${v.issues} (${v.occurrences}x)`).join(", ");
    rows.push(`| Workers Issues (active) | ${issuesRes.value.length}${breakdown ? ` — ${breakdown}` : ""} |`);
    if (recurringNonLog > 0) {
      alerts.push(`Cloudflare Worker "${workerName}" has ${recurringNonLog} recurring active exception/5xx issue(s) in the last 24h (check Cloudflare Observability -> Issues)`);
    }
    if (recentLogOcc >= 50) {
      alerts.push(`Cloudflare Worker "${workerName}" logged ${recentLogOcc} error occurrences in active log issues in the last 24h`);
    }
  } else {
    recordErr("Workers Issues", issuesRes.reason || new Error("unavailable"));
  }

  return { status: cfErrors === 0 ? "OK" : `WARN (${cfErrors} API error(s))`, rows };
}

async function main() {
  const telemetryOnly = process.argv.includes("--telemetry-only");
  const applyUpdates = process.env.APPLY_UPDATES === "true";
  const pkgPath = join(ROOT, "package.json");
  const wranglerPath = join(ROOT, "wrangler.jsonc");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const currentRepo = REPO_BY_PKG[pkg.name] || pkg.name;
  const wranglerText = readFileSync(wranglerPath, "utf8");
  const wrangler = JSON.parse(wranglerText.replace(/^\s*\/\/.*$/gm, ""));

  if (telemetryOnly) {
    const cf = await checkCloudflareTelemetry(wrangler);
    const md = [
      `### Cloudflare Telemetry — ${currentRepo}`,
      "",
      "| Metric | Value |",
      "| --- | --- |",
      ...cf.rows,
      ...(alerts.length ? ["", "**Alerts:**", ...alerts.map((a) => `- ${a}`)] : [])
    ];
    console.log(md.join("\n"));
    return;
  }

  const currentWrangler = pkg.devDependencies?.wrangler || "";
  const currentNpm = String(pkg.packageManager || "").replace(/^npm@/, "");
  const currentNodeMajor = Number(readFileSync(join(ROOT, ".nvmrc"), "utf8").trim());
  const currentCompat = wrangler.compatibility_date || "";
  const liveUrl = `https://${wrangler.name}.vasilispngs.workers.dev`;

  const [latestWrangler, latestNpm, latestNode] = await Promise.all([
    npmLatest("wrangler").catch(() => null),
    npmLatest("npm").catch(() => null),
    nodeLatestLts().catch(() => null)
  ]);

  const appliedChanges = [];
  let targetNpm = currentNpm;

  if (latestNpm && semverGt(latestNpm, currentNpm)) {
    if (majorOf(latestNpm) === majorOf(currentNpm) && applyUpdates) {
      pkg.packageManager = `npm@${latestNpm}`;
      writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
      targetNpm = latestNpm;
      appliedChanges.push(`npm ${currentNpm} -> ${latestNpm}`);
    } else if (majorOf(latestNpm) > majorOf(currentNpm)) {
      alerts.push(`Major npm release available: ${currentNpm} -> ${latestNpm}`);
    } else {
      notes.push(`npm update available (dry-run): ${currentNpm} -> ${latestNpm}`);
    }
  }

  if (latestWrangler && semverGt(latestWrangler, currentWrangler)) {
    if (majorOf(latestWrangler) === majorOf(currentWrangler) && applyUpdates) {
      const cmd = targetNpm ? "npx" : "npm";
      const args = targetNpm
        ? ["--yes", `npm@${targetNpm}`, "install", "--save-dev", "--save-exact", `wrangler@${latestWrangler}`]
        : ["install", "--save-dev", "--save-exact", `wrangler@${latestWrangler}`];
      const installRes = run(cmd, args);
      if (installRes.status === 0) {
        appliedChanges.push(`wrangler ${currentWrangler} -> ${latestWrangler}`);
      } else {
        alerts.push(`Failed installing wrangler@${latestWrangler}`);
      }
    } else if (majorOf(latestWrangler) > majorOf(currentWrangler)) {
      alerts.push(`Major wrangler release available: ${currentWrangler} -> ${latestWrangler}`);
    } else {
      notes.push(`wrangler update available (dry-run): ${currentWrangler} -> ${latestWrangler}`);
    }
  }

  const workerdCompat = readWorkerdCompat();
  if (workerdCompat && currentCompat && workerdCompat > currentCompat) {
    if (applyUpdates) {
      const updatedWrangler = wranglerText.replace(
        /"compatibility_date"\s*:\s*"\d{4}-\d{2}-\d{2}"/,
        `"compatibility_date": "${workerdCompat}"`
      );
      writeFileSync(wranglerPath, updatedWrangler);
      appliedChanges.push(`compatibility_date ${currentCompat} -> ${workerdCompat}`);
    } else {
      notes.push(`compatibility_date advance available (dry-run): ${currentCompat} -> ${workerdCompat}`);
    }
  }

  if (latestNode && latestNode.major > currentNodeMajor) {
    alerts.push(`New Node.js LTS major available: Node ${currentNodeMajor} -> Node ${latestNode.major} (${latestNode.version})`);
  }

  const pinnedActions = readPinnedActionMajors();
  for (const [action, currentMajor] of pinnedActions) {
    try {
      const latestMajor = await githubLatestMajor(action);
      if (latestMajor && latestMajor > currentMajor) {
        alerts.push(`GitHub Action ${action} major update available: v${currentMajor} -> v${latestMajor}`);
      }
    } catch {}
  }

  const pinnedTools = readPinnedWorkflowPackages();
  const outdatedTools = [];
  for (const [tool, currentVer] of pinnedTools) {
    try {
      const latestVer = await npmLatest(tool);
      if (latestVer && semverGt(latestVer, currentVer)) {
        outdatedTools.push(`${tool} ${currentVer} -> ${latestVer}`);
      }
    } catch {}
  }
  if (outdatedTools.length > 0) {
    alerts.push(`CI workflow tool updates available: ${outdatedTools.join(", ")}`);
  }

  const failedSteps = runVerificationSuite();
  let pushStatus = "none";

  if (appliedChanges.length > 0) {
    if (failedSteps.length > 0) {
      run("git", ["checkout", "--", "package.json", "package-lock.json", "wrangler.jsonc"]);
      const msg = `Auto-update (${appliedChanges.join(", ")}) reverted because checks failed: ${failedSteps.join(", ")}`;
      alerts.push(msg);
      hardFailures.push(msg);
      pushStatus = "reverted";
    } else if (process.env.GITHUB_ACTIONS) {
      const diff = run("git", ["status", "--porcelain", "package.json", "package-lock.json", "wrangler.jsonc"], { capture: true });
      if (diff.stdout.trim()) {
        run("git", ["config", "user.name", "github-actions[bot]"]);
        run("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
        run("git", ["add", "package.json", "package-lock.json", "wrangler.jsonc"]);
        const commitMsg = `Update ${appliedChanges.join(", ")}`;
        const commitRes = run("git", ["commit", "-m", commitMsg]);
        if (commitRes.status === 0) {
          const pushRes = run("git", ["push", "origin", "HEAD:main"]);
          if (pushRes.status === 0) {
            pushStatus = `pushed (${appliedChanges.join(", ")})`;
          } else {
            alerts.push(`Verified update commit could not push to main (${appliedChanges.join(", ")})`);
            pushStatus = "push-failed";
          }
        }
      }
    } else {
      pushStatus = `local-only (${appliedChanges.join(", ")})`;
    }
  } else if (failedSteps.length > 0) {
    const msg = `Daily verification failed: ${failedSteps.join(", ")}`;
    alerts.push(msg);
    hardFailures.push(msg);
  }

  const [liveStatus, branchStatus, cf] = await Promise.all([
    checkLiveEndpoint(liveUrl),
    checkStaleBranches(),
    checkCloudflareTelemetry(wrangler)
  ]);

  await syncIssue(currentRepo);

  const report = [
    `### Daily Maintenance — ${currentRepo}`,
    "",
    "| Check | Result |",
    "| --- | --- |",
    `| wrangler | ${currentWrangler} (latest: ${latestWrangler || "unknown"}) |`,
    `| npm | ${currentNpm} (latest: ${latestNpm || "unknown"}) |`,
    `| Node LTS | ${currentNodeMajor} (latest LTS: ${latestNode ? `${latestNode.major} / ${latestNode.version}` : "unknown"}) |`,
    `| compatibility_date | ${currentCompat} (workerd: ${workerdCompat || "unknown"}) |`,
    `| Auto-updates | ${pushStatus} |`,
    `| Verification suite | ${failedSteps.length === 0 ? "PASS" : `FAIL (${failedSteps.join(", ")})`} |`,
    `| Live Worker (${liveUrl}) | ${liveStatus} |`,
    `| Remote branches | ${branchStatus} |`,
    `| Cloudflare telemetry | ${cf.status} |`,
    `| Open alerts | ${alerts.length} |`,
    ...(cf.rows.length
      ? ["", "#### Cloudflare Telemetry & Quotas", "", "| Metric | Value |", "| --- | --- |", ...cf.rows]
      : []),
    ...(notes.length ? ["", "**Notes:**", ...notes.map((n) => `- ${n}`)] : []),
    ...(alerts.length ? ["", "**Alerts:**", ...alerts.map((a) => `- ${a}`)] : [])
  ];
  console.log(`\n${report.join("\n")}`);
  writeSummary(report);

  if (hardFailures.length > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
