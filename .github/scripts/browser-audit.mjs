import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const PUBLIC_DIR = join(ROOT, "public");
const APP_NAME = "AdblockDNS";
const THEME_KEY = "adblock.theme";
const ROUTES = ["/", "/protection", "/settings", "/settings/devices/1700000000000"];
const VIEWPORTS = [
  { name: "mobile-390", width: 390, height: 844, scale: 2, mobile: true },
  { name: "desktop-1280", width: 1280, height: 800, scale: 1, mobile: false },
  { name: "xl-1600", width: 1600, height: 900, scale: 1, mobile: false },
  { name: "qhd-2560", width: 2560, height: 1440, scale: 2, mobile: false },
  { name: "uhd-3840", width: 3840, height: 2160, scale: 1, mobile: false }
];
const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".woff2": "font/woff2"
};

const now = Date.now();
const MOCK_DEVICE_TOKEN = "a1b2c3d4e5f60718293a4b5c";
const MOCK_STATE = {
  settings: {
    enabled: true,
    pausedUntil: 0,
    resolver: "https://cloudflare-dns.com/dns-query",
    logEnabled: true,
    deployHookSet: true
  },
  list: {
    builtAt: now - 3600000,
    compiled: [
      {
        url: "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/wildcard/pro.mini-onlydomains.txt",
        name: "HaGeZi Multi PRO mini",
        domains: 98420
      }
    ],
    sources: [
      {
        url: "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/wildcard/pro.mini-onlydomains.txt",
        name: "HaGeZi Multi PRO mini"
      }
    ]
  },
  devices: [
    { token: MOCK_DEVICE_TOKEN, name: "Phone", created_at: 1700000000000, last_seen_at: now - 120000 },
    { token: "f6e5d4c3b2a1908172635445", name: "Laptop", created_at: 1700000100000, last_seen_at: now - 600000 }
  ],
  host: "adblock.vasilispngs.workers.dev"
};
const MOCK_LOG = [
  { id: 103, at: now - 30000, token: MOCK_DEVICE_TOKEN, name: "metrics.example.com", type: "HTTPS", action: "block", source: "list", rule: "example.com" },
  { id: 102, at: now - 90000, token: MOCK_DEVICE_TOKEN, name: "news.example.org", type: "A", action: "allow", source: "none", rule: null },
  { id: 101, at: now - 180000, token: "f6e5d4c3b2a1908172635445", name: "ads.tracker.net", type: "A", action: "block", source: "custom", rule: "tracker.net" }
];
const MOCK_RULES = [
  { host: "tracker.net", action: "block", created_at: now - 86400000 },
  { host: "cdn.example.org", action: "allow", created_at: now - 43200000 }
];

function handleApi(req, res, url) {
  const sendJson = (body, status = 200) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/api/state") return sendJson(MOCK_STATE);
  if (url.pathname === "/api/log") return sendJson({ log: MOCK_LOG, more: false, latest: 103 });
  if (url.pathname === "/api/rules") return sendJson({ rules: MOCK_RULES });
  if (url.pathname === "/api/report") return sendJson({ ok: true });
  return sendJson({ ok: true });
}

function parseHeaders(text) {
  const sections = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: {} };
      sections.push(current);
    } else if (current) {
      const idx = line.indexOf(":");
      if (idx > 0) current.headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
  }
  return sections;
}

function headersForPath(sections, pathname) {
  const out = {};
  for (const section of sections) {
    const prefix = section.pattern.endsWith("/*") ? section.pattern.slice(0, -1) : section.pattern;
    if (section.pattern === "/*" || pathname === section.pattern || (section.pattern.endsWith("/*") && pathname.startsWith(prefix))) {
      Object.assign(out, section.headers);
    }
  }
  return out;
}

function startServer() {
  const headerSections = parseHeaders(readFileSync(join(PUBLIC_DIR, "_headers"), "utf8"));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname.startsWith("/api/")) {
      req.resume();
      handleApi(req, res, url);
      return;
    }
    const candidate = resolve(PUBLIC_DIR, url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, ""));
    const file = candidate.startsWith(PUBLIC_DIR) && existsSync(candidate) && Boolean(extname(candidate))
      ? candidate
      : join(PUBLIC_DIR, "index.html");
    const body = readFileSync(file);
    const headers = {
      ...headersForPath(headerSections, url.pathname),
      "content-type": MIME[extname(file)] || "application/octet-stream"
    };
    res.writeHead(200, headers);
    res.end(body);
  });
  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolvePromise({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter(Boolean);
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  throw new Error("No Chrome/Chromium binary found");
}

async function loadPlaywright() {
  const dirs = (process.env.NODE_PATH || "").split(":").filter(Boolean);
  const req = createRequire(dirs[0] ? join(dirs[0], "_anchor.cjs") : import.meta.url);
  try {
    return req("playwright-core");
  } catch {
    return import(pathToFileURL(req.resolve("playwright-core")).href);
  }
}

function writeSummary(lines) {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  appendFileSync(path, `${lines.join("\n")}\n\n`);
}

async function auditPage(page, mobile) {
  return page.evaluate((isMobile) => {
    const parseColor = (str) => {
      if (!str || str === "transparent") return [0, 0, 0, 0];
      const srgb = str.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/);
      if (srgb) {
        const a = srgb[4] ? (srgb[4].endsWith("%") ? parseFloat(srgb[4]) / 100 : parseFloat(srgb[4])) : 1;
        return [parseFloat(srgb[1]) * 255, parseFloat(srgb[2]) * 255, parseFloat(srgb[3]) * 255, a];
      }
      const rgb = str.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
      if (rgb) {
        const a = rgb[4] ? (rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4])) : 1;
        return [parseFloat(rgb[1]), parseFloat(rgb[2]), parseFloat(rgb[3]), a];
      }
      return null;
    };
    const composite = (fg, bg) => {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1
      ];
    };
    const luminance = ([r, g, b]) => {
      const lin = [r, g, b].map((c) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    const contrast = (c1, c2) => {
      const l1 = luminance(c1);
      const l2 = luminance(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el) => {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) chain.push(bg);
        cur = cur.parentElement;
      }
      let base = [255, 255, 255, 1];
      for (let i = chain.length - 1; i >= 0; i -= 1) base = composite(chain[i], base);
      return base;
    };
    const visible = (el) => {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const issues = [];
    const overflow = Math.round(document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) issues.push(`horizontal overflow ${overflow}px`);

    const view = document.getElementById("view");
    if (!view || view.children.length === 0) issues.push("empty #view container");

    for (const el of document.querySelectorAll("#app button, #app a[href]")) {
      if (!visible(el)) continue;
      if (el.closest("[aria-hidden='true']")) continue;
      const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").trim();
      const labelledBy = el.getAttribute("aria-labelledby");
      const labelText = labelledBy ? (document.getElementById(labelledBy)?.textContent || "").trim() : "";
      if (!name && !labelText) issues.push(`missing accessible name on <${el.tagName.toLowerCase()} class="${el.className}">`);
    }

    if (isMobile) {
      for (const el of document.querySelectorAll(".nav-item, .icon-btn, .fab")) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 43.5 || r.height < 43.5) {
          issues.push(`small touch target ${Math.round(r.width)}x${Math.round(r.height)} on ${el.className}`);
        }
      }
    }

    let contrastChecked = 0;
    for (const el of document.querySelectorAll("#app h1, #app h2, #app .bar-title, #app .nav-item[aria-current='page'] .nav-label, #app .btn, #app .row-title, #app .status-title")) {
      if (!visible(el)) continue;
      if (!el.textContent.trim()) continue;
      if (el.closest("[disabled], [aria-disabled='true']")) continue;
      const s = getComputedStyle(el);
      const fg = parseColor(s.color);
      if (!fg || fg[3] < 0.9) continue;
      const bg = effectiveBg(el);
      const ratio = contrast(composite(fg, bg), bg);
      const size = parseFloat(s.fontSize);
      const weight = parseInt(s.fontWeight, 10) || 400;
      const threshold = size >= 24 || (size >= 18.66 && weight >= 700) ? 3.0 : 4.5;
      contrastChecked += 1;
      if (ratio < threshold) {
        issues.push(`low contrast ${ratio.toFixed(2)}:1 (<${threshold}) on "${el.textContent.trim().slice(0, 24)}"`);
      }
    }

    return { issues, overflow, contrastChecked };
  }, mobile);
}

async function main() {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : null;
  if (outDir) mkdirSync(outDir, { recursive: true });

  const { chromium } = await loadPlaywright();
  const { server, origin } = await startServer();
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  const failures = [];
  const rows = [];
  let shots = 0;

  try {
    for (const scheme of ["light", "dark"]) {
      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          deviceScaleFactor: vp.scale,
          colorScheme: scheme
        });
        await context.addInitScript(([key, val]) => {
          localStorage.setItem(key, val);
        }, [THEME_KEY, scheme]);

        const page = await context.newPage();
        const runtimeErrors = [];
        page.on("pageerror", (err) => runtimeErrors.push(`pageerror: ${err.message}`));
        page.on("console", (msg) => {
          if (msg.type() === "error") runtimeErrors.push(`console.error: ${msg.text()}`);
        });
        page.on("requestfailed", (req) => {
          const reason = req.failure()?.errorText || "";
          if (reason !== "net::ERR_ABORTED") runtimeErrors.push(`requestfailed ${req.url()}: ${reason}`);
        });
        page.on("response", (res) => {
          if (res.status() >= 400) runtimeErrors.push(`HTTP ${res.status()} ${res.url()}`);
        });

        let vpIssues = 0;
        let contrastTotal = 0;
        for (const route of ROUTES) {
          runtimeErrors.length = 0;
          await page.goto(`${origin}${route}`, { waitUntil: "networkidle", timeout: 15000 });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(150);

          const res = await auditPage(page, vp.mobile);
          contrastTotal += res.contrastChecked;
          const allIssues = [...runtimeErrors, ...res.issues];
          if (allIssues.length > 0) {
            vpIssues += allIssues.length;
            for (const issue of allIssues) {
              const msg = `${vp.name} (${scheme}) ${route}: ${issue}`;
              failures.push(msg);
              console.error(`::error::[browser] ${msg}`);
            }
          }

          if (outDir) {
            const slug = route === "/" ? "home" : route.slice(1).replaceAll("/", "_");
            const capturePrimary = route === "/" && (vp.name === "mobile-390" || vp.name === "desktop-1280" || (vp.name === "uhd-3840" && scheme === "dark"));
            const captureSub = route !== "/" && scheme === "dark" && (vp.name === "mobile-390" || vp.name === "desktop-1280");
            if (capturePrimary || captureSub) {
              await page.screenshot({ path: join(outDir, `${slug}-${vp.name}-${scheme}.png`) });
              shots += 1;
            }
          }
        }
        rows.push(`| ${vp.name} (${vp.width}×${vp.height} @${vp.scale}x) | ${scheme} | ${ROUTES.length} | ${contrastTotal} | ${vpIssues === 0 ? "PASS" : `FAIL (${vpIssues})`} |`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  const md = [
    `### Headless Chrome Audit — ${APP_NAME}`,
    "",
    "| Viewport | Theme | Routes | Contrast Checks | Status |",
    "| --- | --- | ---: | ---: | --- |",
    ...rows,
    "",
    outDir ? `Captured ${shots} reference screenshots.` : ""
  ].filter(Boolean);
  console.log(md.join("\n"));
  writeSummary(md);

  if (failures.length > 0) {
    console.error(`\nBrowser audit failed with ${failures.length} issue(s).`);
    process.exit(1);
  }
  console.log(`\nBrowser audit passed (${ROUTES.length * VIEWPORTS.length * 2} views verified).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
