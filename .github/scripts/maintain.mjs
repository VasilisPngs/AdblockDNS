import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

async function main() {
  const applyUpdates = process.env.APPLY_UPDATES === "true";
  const pkgPath = join(ROOT, "package.json");
  const wranglerPath = join(ROOT, "wrangler.jsonc");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const currentRepo = REPO_BY_PKG[pkg.name] || pkg.name;
  const wranglerText = readFileSync(wranglerPath, "utf8");
  const wrangler = JSON.parse(wranglerText.replace(/^\s*\/\/.*$/gm, ""));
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

  const [liveStatus, branchStatus] = await Promise.all([
    checkLiveEndpoint(liveUrl),
    checkStaleBranches()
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
    `| Open alerts | ${alerts.length} |`,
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
