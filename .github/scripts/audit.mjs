import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";

const ROOT = process.cwd();
const ALL_REPOS = ["AppUpdater", "Adblock", "VideoPlayer", "AdblockDNS", "GymTracker", "News"];
const WEB_REPOS = ["AdblockDNS", "GymTracker", "News"];
const REPO_BY_PKG = { adblockdns: "AdblockDNS", gymtracker: "GymTracker", news: "News" };
const MOTION_TOKENS = ["--md-fast-spatial", "--md-default-spatial", "--md-fast-effects", "--md-default-effects"];
const ALLOWED_SW_COMMENT = "WebKit skips soft SW updates when a navigation static route names a cache.";
const UNUSED_CSS_ALLOW = { adblockdns: new Set(["--md-default-spatial"]) };
const GENERATED_IMPORTS = new Set(["blocklist.txt", "blocklist-meta.json", "state-snapshot.json"]);
const BCD_FEATURES = [
  ["HTMLDialogElement.closedBy", "api.HTMLDialogElement.closedBy"],
  ["popover=hint", "html.global_attributes.popover.hint"],
  ["Document.ariaNotify", "api.Document.ariaNotify"],
  ["URLPattern", "api.URLPattern"],
  ["Navigation API", "api.Navigation"],
  ["Map.getOrInsertComputed", "javascript.builtins.Map.getOrInsertComputed"],
  ["Uint8Array.fromBase64", "javascript.builtins.Uint8Array.fromBase64"],
  ["CSS light-dark()", "css.types.color.light-dark"],
  ["CSS :has()", "css.selectors.has"],
  ["CSS @starting-style", "css.at-rules.starting-style"],
  ["CSS interpolate-size", "css.properties.interpolate-size"]
];

const errors = [];
const warnings = [];
const summary = [];

function fail(scope, message) {
  errors.push(`[${scope}] ${message}`);
  console.error(`::error::[${scope}] ${message}`);
}

function warn(scope, message) {
  warnings.push(`[${scope}] ${message}`);
  console.warn(`::warning::[${scope}] ${message}`);
}

function writeSummary(lines) {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  appendFileSync(path, `${lines.join("\n")}\n\n`);
}

function walk(dir, filter = () => true) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out.sort();
}

function rel(file) {
  return relative(ROOT, file).replaceAll("\\", "/");
}

function parseShellEntries(swText) {
  const match = swText.match(/const\s+SHELL\s*=\s*\[([\s\S]*?)\];/);
  if (!match) return null;
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function runSizes(bundleDir) {
  const swText = readFileSync(join(ROOT, "public/sw.js"), "utf8");
  const shell = parseShellEntries(swText) || [];
  let shellRaw = 0;
  let shellBr = 0;
  for (const entry of shell) {
    const filePath = entry === "/" ? join(ROOT, "public/index.html") : join(ROOT, "public", entry.slice(1));
    if (!existsSync(filePath)) continue;
    const buf = readFileSync(filePath);
    shellRaw += buf.length;
    shellBr += brotliCompressSync(buf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }).length;
  }
  let workerRaw = 0;
  let workerGzip = 0;
  let workerFiles = 0;
  for (const file of walk(resolve(bundleDir), (f) => !f.endsWith(".map"))) {
    const buf = readFileSync(file);
    workerRaw += buf.length;
    workerGzip += gzipSync(buf, { level: 9 }).length;
    workerFiles += 1;
  }
  const kb = (bytes) => `${(bytes / 1024).toFixed(2)} KiB`;
  const lines = [
    "### Payload & Bundle Sizes",
    "",
    "| Surface | Files | Raw | Compressed |",
    "| --- | ---: | ---: | ---: |",
    `| Precached shell (Brotli q4) | ${shell.length} | ${kb(shellRaw)} (${shellRaw} B) | ${kb(shellBr)} (${shellBr} B) |`,
    `| Worker bundle (gzip) | ${workerFiles} | ${kb(workerRaw)} (${workerRaw} B) | ${kb(workerGzip)} (${workerGzip} B) |`
  ];
  console.log(lines.join("\n"));
  writeSummary(lines);
}

const nodePathDirs = (process.env.NODE_PATH || "").split(":").filter(Boolean);
const pkgReq = createRequire(nodePathDirs[0] ? join(nodePathDirs[0], "_anchor.cjs") : import.meta.url);

async function loadTool(name) {
  try {
    return pkgReq(name);
  } catch {
    const resolved = pkgReq.resolve(name);
    const mod = await import(pathToFileURL(resolved).href);
    return mod.default ?? mod;
  }
}

async function checkEslint() {
  const { ESLint } = await loadTool("eslint");
  const js = await loadTool("@eslint/js");
  const globals = await loadTool("globals");
  const workerGlobals = {
    ...globals.serviceworker,
    ...globals.es2026,
    AbortSignal: "readonly",
    CompressionStream: "readonly",
    DecompressionStream: "readonly",
    DigestStream: "readonly",
    FixedLengthStream: "readonly",
    HTMLRewriter: "readonly",
    URLPattern: "readonly",
    WebSocketPair: "readonly",
    caches: "readonly",
    crypto: "readonly",
    structuredClone: "readonly"
  };
  const sharedRules = {
    "no-empty": ["error", { allowEmptyCatch: true }],
    "no-eval": "error",
    "no-implied-eval": "error",
    "no-new-func": "error",
    "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }]
  };
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      js.configs.recommended,
      {
        files: ["src/**/*.js"],
        languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: workerGlobals },
        rules: sharedRules
      },
      {
        files: ["public/app/**/*.js"],
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: "module",
          globals: { ...globals.browser, URLPattern: "readonly", navigation: "readonly", trustedTypes: "readonly" }
        },
        rules: sharedRules
      },
      {
        files: ["public/sw.js"],
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: "script",
          globals: { ...globals.serviceworker, URLPattern: "readonly" }
        },
        rules: sharedRules
      },
      {
        files: ["scripts/**/*.mjs", "test/**/*.mjs", ".github/scripts/**/*.mjs"],
        languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
        rules: sharedRules
      },
      {
        files: [".github/scripts/browser-audit.mjs"],
        languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.node, ...globals.browser } },
        rules: sharedRules
      }
    ]
  });
  const targets = [
    ...walk(join(ROOT, "src"), (f) => f.endsWith(".js")),
    ...walk(join(ROOT, "public/app"), (f) => f.endsWith(".js")),
    join(ROOT, "public/sw.js"),
    ...walk(join(ROOT, "scripts"), (f) => f.endsWith(".mjs")),
    ...walk(join(ROOT, "test"), (f) => f.endsWith(".mjs")),
    ...walk(join(ROOT, ".github/scripts"), (f) => f.endsWith(".mjs"))
  ].filter((f) => existsSync(f));
  const results = await eslint.lintFiles(targets);
  let errCount = 0;
  let warnCount = 0;
  for (const res of results) {
    for (const msg of res.messages) {
      const loc = `${rel(res.filePath)}:${msg.line}:${msg.column}`;
      const text = `${loc} ${msg.message} (${msg.ruleId || "syntax"})`;
      if (msg.severity === 2) {
        errCount += 1;
        fail("eslint", text);
      } else {
        warnCount += 1;
        fail("eslint", `warning: ${text}`);
      }
    }
  }
  summary.push(`| ESLint | ${errCount === 0 && warnCount === 0 ? "PASS" : "FAIL"} | ${targets.length} files, ${errCount} errors, ${warnCount} warnings |`);
}

function collectDeclNames(node, out) {
  if (!node) return;
  if (node.type === "Identifier") out.add(node.name);
  else if (node.type === "ObjectPattern") {
    for (const prop of node.properties) collectDeclNames(prop.type === "RestElement" ? prop.argument : prop.value, out);
  } else if (node.type === "ArrayPattern") {
    for (const el of node.elements) collectDeclNames(el, out);
  } else if (node.type === "AssignmentPattern") collectDeclNames(node.left, out);
  else if (node.type === "RestElement") collectDeclNames(node.argument, out);
}

function walkAst(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, visit);
    } else if (value && typeof value.type === "string") {
      walkAst(value, visit);
    }
  }
}

async function checkModulesCommentsAndSinks() {
  const espree = await loadTool("espree");
  const modFiles = [
    ...walk(join(ROOT, "src"), (f) => f.endsWith(".js")),
    ...walk(join(ROOT, "public/app"), (f) => f.endsWith(".js")),
    ...walk(join(ROOT, "scripts"), (f) => f.endsWith(".mjs")),
    ...walk(join(ROOT, "test"), (f) => f.endsWith(".mjs")),
    ...walk(join(ROOT, ".github/scripts"), (f) => f.endsWith(".mjs"))
  ];
  const parsed = new Map();
  let commentIssues = 0;
  let sinkIssues = 0;

  for (const file of modFiles) {
    const code = readFileSync(file, "utf8");
    const relPath = rel(file);
    let ast;
    try {
      ast = espree.parse(code, { ecmaVersion: "latest", sourceType: "module", comment: true, loc: true });
    } catch (error) {
      fail("parse", `${relPath}: ${error.message}`);
      continue;
    }
    if (!relPath.startsWith("test/")) {
      for (const c of ast.comments || []) {
        if (c.type === "Line" && c.loc.start.line === 1 && c.value.startsWith("!")) continue;
        commentIssues += 1;
        fail("comments", `${relPath}:${c.loc.start.line} unexpected comment`);
      }
    }
    if (relPath.startsWith("src/") || relPath.startsWith("public/app/")) {
      walkAst(ast, (node) => {
        if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
          const prop = node.property.name;
          if (prop === "innerHTML" || prop === "outerHTML" || prop === "insertAdjacentHTML") {
            sinkIssues += 1;
            fail("security", `${relPath}:${node.loc.start.line} disallowed DOM sink .${prop}`);
          }
          if (prop === "write" && node.object.type === "Identifier" && node.object.name === "document") {
            sinkIssues += 1;
            fail("security", `${relPath}:${node.loc.start.line} disallowed document.write`);
          }
        }
      });
    }
    const exports = new Set();
    const starReexports = [];
    const imports = [];
    for (const stmt of ast.body) {
      if (stmt.type === "ExportDefaultDeclaration") {
        exports.add("default");
      } else if (stmt.type === "ExportNamedDeclaration") {
        if (stmt.declaration) {
          if (stmt.declaration.id) exports.add(stmt.declaration.id.name);
          else if (stmt.declaration.declarations) {
            for (const d of stmt.declaration.declarations) collectDeclNames(d.id, exports);
          }
        }
        for (const spec of stmt.specifiers || []) {
          exports.add(spec.exported.name);
        }
        if (stmt.source) {
          imports.push({
            source: stmt.source.value,
            specifiers: (stmt.specifiers || []).map((s) => ({ kind: "named", imported: s.local.name })),
            line: stmt.loc.start.line
          });
        }
      } else if (stmt.type === "ExportAllDeclaration") {
        starReexports.push(stmt.source.value);
        imports.push({ source: stmt.source.value, specifiers: [{ kind: "namespace" }], line: stmt.loc.start.line });
      } else if (stmt.type === "ImportDeclaration") {
        const specs = stmt.specifiers.map((s) => {
          if (s.type === "ImportDefaultSpecifier") return { kind: "default", imported: "default" };
          if (s.type === "ImportNamespaceSpecifier") return { kind: "namespace" };
          return { kind: "named", imported: s.imported.name };
        });
        imports.push({ source: stmt.source.value, specifiers: specs, line: stmt.loc.start.line });
      }
    }
    walkAst(ast, (node) => {
      if (node.type === "ImportExpression" && node.source.type === "Literal" && typeof node.source.value === "string") {
        imports.push({ source: node.source.value, specifiers: [{ kind: "namespace" }], line: node.loc.start.line });
      }
    });
    parsed.set(file, { relPath, ast, code, exports, starReexports, imports });
  }

  const swFile = join(ROOT, "public/sw.js");
  const swAst = espree.parse(readFileSync(swFile, "utf8"), { ecmaVersion: "latest", sourceType: "script", comment: true, loc: true });
  for (const c of swAst.comments || []) {
    if (c.value.trim() !== ALLOWED_SW_COMMENT) {
      commentIssues += 1;
      fail("comments", `public/sw.js:${c.loc.start.line} unexpected comment`);
    }
  }

  function resolveExports(file, seen = new Set()) {
    if (seen.has(file)) return new Set();
    seen.add(file);
    const info = parsed.get(file);
    if (!info) return new Set();
    const all = new Set(info.exports);
    for (const src of info.starReexports) {
      if (!src.startsWith(".")) continue;
      const target = resolve(dirname(file), src);
      for (const name of resolveExports(target, seen)) {
        if (name !== "default") all.add(name);
      }
    }
    return all;
  }

  const usedExports = new Map();
  let importIssues = 0;
  for (const [file, info] of parsed) {
    for (const imp of info.imports) {
      if (!imp.source.startsWith(".")) continue;
      const target = resolve(dirname(file), imp.source);
      const base = imp.source.split("/").pop();
      if (!existsSync(target)) {
        if (GENERATED_IMPORTS.has(base) && existsSync(join(ROOT, "test/fixtures", base))) continue;
        importIssues += 1;
        fail("modules", `${info.relPath}:${imp.line} unresolved import "${imp.source}"`);
        continue;
      }
      if (!parsed.has(target)) continue;
      const targetExports = resolveExports(target);
      let used = usedExports.get(target);
      if (!used) usedExports.set(target, (used = new Set()));
      for (const spec of imp.specifiers) {
        if (spec.kind === "namespace") {
          for (const name of targetExports) used.add(name);
        } else {
          used.add(spec.imported);
          if (!targetExports.has(spec.imported)) {
            importIssues += 1;
            fail("modules", `${info.relPath}:${imp.line} missing export "${spec.imported}" in ${rel(target)}`);
          }
        }
      }
    }
  }

  let unusedExportCount = 0;
  for (const [file, info] of parsed) {
    if (!info.relPath.startsWith("src/") && !info.relPath.startsWith("public/app/")) continue;
    if (info.relPath === "public/app/main.js" || info.relPath === "public/app/report.js") continue;
    const used = usedExports.get(file) || new Set();
    for (const name of info.exports) {
      if (info.relPath === "src/index.js" && (name === "default" || name === "RestTimer")) continue;
      if (!used.has(name)) {
        unusedExportCount += 1;
        fail("modules", `${info.relPath} unused export "${name}"`);
      }
    }
  }

  summary.push(`| ES Modules & Hygiene | ${importIssues + unusedExportCount + commentIssues + sinkIssues === 0 ? "PASS" : "FAIL"} | ${parsed.size} modules, ${importIssues} import errors, ${unusedExportCount} unused exports, ${commentIssues} comments, ${sinkIssues} unsafe sinks |`);
  return parsed;
}

function parseHeadersFile(text) {
  const sections = new Map();
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      sections.set(current, new Map());
    } else if (current) {
      const idx = line.indexOf(":");
      if (idx > 0) sections.get(current).set(line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim());
    }
  }
  return sections;
}

function checkSwHtmlAndSecurity() {
  const swText = readFileSync(join(ROOT, "public/sw.js"), "utf8");
  const htmlText = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const headersText = readFileSync(join(ROOT, "public/_headers"), "utf8");
  let issues = 0;

  if (!/^const\s+VERSION\s*=\s*"dev";$/m.test(swText)) {
    issues += 1;
    fail("sw", 'public/sw.js VERSION must remain "dev" in git');
  }
  if (!/urlPattern:\s*"\/\?"[\s\S]{0,120}source:\s*"cache"/.test(swText)) {
    issues += 1;
    fail("sw", 'public/sw.js "/?" static route must use source: "cache" (WebKit soft-update workaround)');
  }

  const shell = parseShellEntries(swText);
  if (!shell) {
    issues += 1;
    fail("sw", "public/sw.js missing SHELL array");
  } else {
    const shellSet = new Set();
    for (const entry of shell) {
      if (shellSet.has(entry)) {
        issues += 1;
        fail("sw", `duplicate SHELL entry: ${entry}`);
      }
      shellSet.add(entry);
      const diskPath = entry === "/" ? join(ROOT, "public/index.html") : join(ROOT, "public", entry.slice(1));
      if (!existsSync(diskPath)) {
        issues += 1;
        fail("sw", `SHELL entry missing on disk: ${entry}`);
      }
    }
    const requiredAssets = [
      "/",
      "/manifest.webmanifest",
      "/icons/icon.svg",
      ...walk(join(ROOT, "public/app")).map((f) => `/${relative(join(ROOT, "public"), f).replaceAll("\\", "/")}`),
      ...walk(join(ROOT, "public/fonts"), (f) => f.endsWith(".woff2")).map((f) => `/${relative(join(ROOT, "public"), f).replaceAll("\\", "/")}`),
      ...walk(join(ROOT, "public/sounds")).map((f) => `/${relative(join(ROOT, "public"), f).replaceAll("\\", "/")}`)
    ];
    for (const asset of requiredAssets) {
      if (!shellSet.has(asset)) {
        issues += 1;
        fail("sw", `asset missing from public/sw.js SHELL: ${asset}`);
      }
    }
  }

  const preloads = [...htmlText.matchAll(/<link\s+rel="modulepreload"\s+href="([^"]+)">/g)].map((m) => m[1]);
  const preloadSet = new Set(preloads);
  const appJsFiles = walk(join(ROOT, "public/app"), (f) => f.endsWith(".js")).map((f) => `/${relative(join(ROOT, "public"), f).replaceAll("\\", "/")}`);
  for (const jsFile of appJsFiles) {
    if (!preloadSet.has(jsFile)) {
      issues += 1;
      fail("html", `missing <link rel="modulepreload"> in public/index.html for ${jsFile}`);
    }
  }
  for (const href of preloadSet) {
    if (!existsSync(join(ROOT, "public", href.slice(1)))) {
      issues += 1;
      fail("html", `stale <link rel="modulepreload"> in public/index.html: ${href}`);
    }
  }

  const headers = parseHeadersFile(headersText);
  const rootHeaders = headers.get("/*");
  if (!rootHeaders) {
    issues += 1;
    fail("security", "public/_headers missing /* section");
  } else {
    const csp = rootHeaders.get("content-security-policy") || "";
    const requiredCsp = [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'none'",
      "trusted-types sw",
      "require-trusted-types-for 'script'"
    ];
    for (const token of requiredCsp) {
      if (!csp.includes(token)) {
        issues += 1;
        fail("security", `CSP missing required directive: ${token}`);
      }
    }
    const inlineHashes = new Set();
    for (const match of htmlText.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const hash = `'sha256-${createHash("sha256").update(match[1], "utf8").digest("base64")}'`;
      inlineHashes.add(hash);
      if (!csp.includes(hash)) {
        issues += 1;
        fail("security", `inline <script> hash missing from CSP: ${hash}`);
      }
    }
    for (const m of csp.matchAll(/'sha256-[^']+'/g)) {
      if (!inlineHashes.has(m[0])) {
        issues += 1;
        fail("security", `stale CSP script hash not matching public/index.html: ${m[0]}`);
      }
    }
    const exactChecks = [
      ["x-frame-options", "DENY"],
      ["x-content-type-options", "nosniff"],
      ["referrer-policy", "no-referrer"],
      ["cross-origin-resource-policy", "same-origin"]
    ];
    for (const [name, expected] of exactChecks) {
      if (rootHeaders.get(name) !== expected) {
        issues += 1;
        fail("security", `public/_headers ${name} expected "${expected}", got "${rootHeaders.get(name) || ""}"`);
      }
    }
    if (!(rootHeaders.get("strict-transport-security") || "").includes("max-age=31536000")) {
      issues += 1;
      fail("security", "public/_headers missing strong Strict-Transport-Security");
    }
    if (!rootHeaders.get("cross-origin-opener-policy") || !rootHeaders.get("permissions-policy")) {
      issues += 1;
      fail("security", "public/_headers missing COOP or Permissions-Policy");
    }
  }

  const wranglerRaw = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const wrangler = JSON.parse(wranglerRaw);
  if (
    wrangler.observability?.enabled !== true ||
    wrangler.observability?.redact_query_string !== true ||
    wrangler.observability?.issues?.enabled !== true
  ) {
    issues += 1;
    fail("wrangler", "wrangler.jsonc observability.enabled, redact_query_string, and issues.enabled must be true");
  }
  if (wrangler.preview_urls !== false) {
    issues += 1;
    fail("wrangler", "wrangler.jsonc preview_urls must be false");
  }

  summary.push(`| SW, HTML, CSP & Wrangler | ${issues === 0 ? "PASS" : "FAIL"} | ${shell ? shell.length : 0} precached assets, ${preloads.length} modulepreloads, ${issues} issues |`);
}

async function checkCssAndIcons(pkgName, parsed) {
  const csstree = await loadTool("css-tree");
  const cssPath = join(ROOT, "public/app/styles.css");
  const cssText = readFileSync(cssPath, "utf8");
  let issues = 0;

  const ast = csstree.parse(cssText, {
    onParseError(error) {
      issues += 1;
      fail("css", `styles.css:${error.line}:${error.column} ${error.message}`);
    }
  });

  const declaredVars = new Set();
  const usedVars = new Set();
  const keyframes = new Set();
  const usedAnimations = new Set();

  csstree.walk(ast, (node) => {
    if (node.type === "Atrule") {
      const name = node.name.toLowerCase();
      if (name === "supports") {
        issues += 1;
        fail("css", "styles.css contains disallowed @supports block");
      } else if (name === "media" && node.prelude) {
        const prelude = csstree.generate(node.prelude);
        if (/\(\s*(?:min|max)-width\s*:/.test(prelude)) {
          issues += 1;
          fail("css", `styles.css uses legacy media query syntax: @media ${prelude}`);
        }
      } else if (name === "keyframes" && node.prelude) {
        keyframes.add(csstree.generate(node.prelude).trim());
      }
    } else if (node.type === "Declaration") {
      if (node.property.startsWith("--")) {
        declaredVars.add(node.property);
      }
      if (node.property === "animation" || node.property === "animation-name") {
        const val = csstree.generate(node.value);
        for (const token of val.split(/[\s,]+/)) {
          if (token) usedAnimations.add(token);
        }
      }
    } else if (node.type === "Function" && node.name === "var") {
      const first = node.children.first;
      if (first && first.type === "Identifier" && first.name.startsWith("--")) {
        usedVars.add(first.name);
      }
    }
  });

  const appJsFiles = [...parsed.entries()].filter(([, info]) => info.relPath.startsWith("public/app/"));
  const jsVars = new Set();
  for (const [, info] of appJsFiles) {
    for (const m of info.code.matchAll(/--[a-z][a-z0-9-]+/g)) {
      jsVars.add(m[0]);
    }
  }
  const allowUnused = UNUSED_CSS_ALLOW[pkgName] || new Set();
  for (const v of usedVars) {
    if (!declaredVars.has(v) && !jsVars.has(v)) {
      issues += 1;
      fail("css", `styles.css references undefined custom property var(${v})`);
    }
  }
  for (const v of declaredVars) {
    if (!usedVars.has(v) && !jsVars.has(v) && !allowUnused.has(v)) {
      issues += 1;
      fail("css", `styles.css defines unused custom property ${v}`);
    }
  }
  for (const kf of keyframes) {
    if (!usedAnimations.has(kf)) {
      issues += 1;
      fail("css", `styles.css defines unused @keyframes ${kf}`);
    }
  }

  const domFile = join(ROOT, "public/app/dom.js");
  const domInfo = parsed.get(domFile);
  let iconCount = 0;
  if (domInfo) {
    const iconKeys = [];
    for (const stmt of domInfo.ast.body) {
      if (stmt.type !== "VariableDeclaration") continue;
      for (const decl of stmt.declarations) {
        if (decl.id.type === "Identifier" && decl.id.name === "ICONS" && decl.init?.type === "ObjectExpression") {
          for (const prop of decl.init.properties) {
            if (prop.type === "Property") {
              iconKeys.push(prop.key.type === "Identifier" ? prop.key.name : String(prop.key.value));
            }
          }
        }
      }
    }
    iconCount = iconKeys.length;
    const domWithoutIcons = domInfo.code.replace(/const\s+ICONS\s*=\s*\{[\s\S]*?\};/, "");
    const corpus = appJsFiles
      .map(([file, info]) => (file === domFile ? domWithoutIcons : info.code))
      .join("\n");
    for (const key of iconKeys) {
      const quoted = new RegExp(`["'\`]${key}["'\`]`);
      if (!quoted.test(corpus)) {
        issues += 1;
        fail("icons", `public/app/dom.js unused ICONS key "${key}"`);
      }
    }
  }

  summary.push(`| CSS & Icons | ${issues === 0 ? "PASS" : "FAIL"} | ${declaredVars.size} CSS vars, ${keyframes.size} keyframes, ${iconCount} icons, ${issues} issues |`);
}

function checkNpmAudit() {
  const prod = spawnSync("npm", ["audit", "--omit=dev", "--json", "--audit=true"], { cwd: ROOT, encoding: "utf8" });
  let prodTotal = 0;
  let devTotal = 0;
  if (prod.stdout) {
    try {
      const data = JSON.parse(prod.stdout);
      prodTotal = data.metadata?.vulnerabilities?.total || 0;
      if (prodTotal > 0) fail("npm-audit", `${prodTotal} production dependency vulnerabilities found`);
    } catch {
      warn("npm-audit", "could not parse npm audit --omit=dev JSON output");
    }
  }
  const all = spawnSync("npm", ["audit", "--json", "--audit=true"], { cwd: ROOT, encoding: "utf8" });
  if (all.stdout) {
    try {
      const data = JSON.parse(all.stdout);
      devTotal = Math.max(0, (data.metadata?.vulnerabilities?.total || 0) - prodTotal);
    } catch {}
  }
  summary.push(`| Dependencies (\`npm audit\`) | ${prodTotal === 0 ? "PASS" : "FAIL"} | prod: ${prodTotal}, devDependencies (upstream): ${devTotal} |`);
}

function resolveBcd(bcd, dotted) {
  let node = bcd;
  for (const part of dotted.split(".")) node = node?.[part];
  return node?.__compat?.support || null;
}

function formatSupport(entry) {
  const list = Array.isArray(entry) ? entry : [entry];
  const valid = list.find((item) => item && !item.flags && item.version_added && item.version_added !== false);
  if (!valid) return "unsupported";
  return valid.version_added === true ? "yes" : String(valid.version_added);
}

async function checkBrowserCompat() {
  const bcd = await loadTool("@mdn/browser-compat-data");
  const rows = [];
  let missing = 0;
  for (const [label, path] of BCD_FEATURES) {
    const support = resolveBcd(bcd, path);
    if (!support) {
      warn("compat", `BCD path missing: ${path}`);
      continue;
    }
    const chrome = formatSupport(support.chrome);
    const safariIos = formatSupport(support.safari_ios);
    if (chrome === "unsupported" || safariIos === "unsupported") missing += 1;
    rows.push(`| ${label} | Chrome ${chrome} | Safari iOS ${safariIos} |`);
  }
  summary.push(`| Browser Compat (BCD ${bcd.__meta.version}) | PASS | ${rows.length} modern features checked (${missing} partial/progressive) |`);
  return rows;
}

async function fetchRaw(repo, filePath) {
  const url = `https://raw.githubusercontent.com/VasilisPngs/${repo}/main/${filePath}`;
  const headers = { "user-agent": "VasilisPngs-ci" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${repo}/${filePath}`);
  return res.text();
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function normalizeTheme(text) {
  return text.replace(/const\s+STORAGE_KEY\s*=\s*"[^"]+";/, 'const STORAGE_KEY = "__KEY__";');
}

function extractMotionTokens(cssText) {
  const out = {};
  for (const token of MOTION_TOKENS) {
    const m = cssText.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
    out[token] = m ? m[1].trim() : null;
  }
  return out;
}

async function checkCrossRepoParity(currentRepo, strictParity) {
  const report = strictParity ? fail : warn;
  let drifts = 0;
  let checked = 0;
  const localAgentsHash = sha256(readFileSync(join(ROOT, "AGENTS.md"), "utf8"));
  const localTheme = normalizeTheme(readFileSync(join(ROOT, "public/app/theme.js"), "utf8"));
  const localShell = readFileSync(join(ROOT, "public/app/shell.js"), "utf8");
  const localMotion = extractMotionTokens(readFileSync(join(ROOT, "public/app/styles.css"), "utf8"));
  const sharedCiFiles = [".github/workflows/verify.yml", ".github/scripts/audit.mjs", ".github/scripts/maintain.mjs"];
  const localCi = Object.fromEntries(sharedCiFiles.map((f) => [f, existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f), "utf8") : null]));

  try {
    await Promise.all(
      ALL_REPOS.filter((r) => r !== currentRepo).map(async (repo) => {
        const remoteAgents = await fetchRaw(repo, "AGENTS.md");
        checked += 1;
        if (!remoteAgents || sha256(remoteAgents) !== localAgentsHash) {
          drifts += 1;
          report("parity", `AGENTS.md differs between ${currentRepo} and ${repo}`);
        }
      })
    );
    await Promise.all(
      WEB_REPOS.filter((r) => r !== currentRepo).map(async (repo) => {
        const [remoteTheme, remoteCss] = await Promise.all([
          fetchRaw(repo, "public/app/theme.js"),
          fetchRaw(repo, "public/app/styles.css")
        ]);
        checked += 2;
        if (!remoteTheme || normalizeTheme(remoteTheme) !== localTheme) {
          drifts += 1;
          report("parity", `public/app/theme.js differs between ${currentRepo} and ${repo}`);
        }
        if (remoteCss) {
          const remoteMotion = extractMotionTokens(remoteCss);
          for (const token of MOTION_TOKENS) {
            if (remoteMotion[token] !== localMotion[token]) {
              drifts += 1;
              report("parity", `CSS motion token ${token} differs between ${currentRepo} and ${repo}`);
            }
          }
        }
        if ((currentRepo === "AdblockDNS" && repo === "News") || (currentRepo === "News" && repo === "AdblockDNS")) {
          const remoteShell = await fetchRaw(repo, "public/app/shell.js");
          checked += 1;
          if (remoteShell !== localShell) {
            drifts += 1;
            report("parity", `public/app/shell.js differs between ${currentRepo} and ${repo}`);
          }
        }
        for (const f of sharedCiFiles) {
          const remoteFile = await fetchRaw(repo, f);
          if (remoteFile === null && !strictParity) continue;
          checked += 1;
          if (remoteFile !== localCi[f]) {
            drifts += 1;
            report("parity", `${f} differs between ${currentRepo} and ${repo}`);
          }
        }
      })
    );
    summary.push(`| Cross-Repo Parity | ${drifts === 0 ? "PASS" : strictParity ? "FAIL" : "WARN"} | ${checked} checks, ${drifts} drift(s) |`);
  } catch (error) {
    warn("parity", `skipped remote parity check: ${error.message}`);
    summary.push(`| Cross-Repo Parity | SKIP | ${error.message} |`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const sizesIdx = args.indexOf("--sizes");
  if (sizesIdx !== -1) {
    const dir = args[sizesIdx + 1];
    if (!dir) throw new Error("--sizes requires a bundle directory");
    runSizes(dir);
    return;
  }

  const strictParity = args.includes("--strict-parity");
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const currentRepo = REPO_BY_PKG[pkg.name] || pkg.name;

  await checkEslint();
  const parsed = await checkModulesCommentsAndSinks();
  checkSwHtmlAndSecurity();
  await checkCssAndIcons(pkg.name, parsed);
  checkNpmAudit();
  const bcdRows = await checkBrowserCompat();
  await checkCrossRepoParity(currentRepo, strictParity);

  const md = [
    `### Static Audit — ${currentRepo}`,
    "",
    "| Check | Status | Details |",
    "| --- | --- | --- |",
    ...summary,
    "",
    "<details><summary>Modern Web Platform Feature Support</summary>",
    "",
    "| Feature | Chrome | Safari iOS |",
    "| --- | --- | --- |",
    ...bcdRows,
    "",
    "</details>"
  ];
  console.log(md.join("\n"));
  writeSummary(md);

  if (errors.length > 0) {
    console.error(`\nStatic audit failed with ${errors.length} error(s).`);
    process.exit(1);
  }
  console.log(`\nStatic audit passed (${warnings.length} warning(s)).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
