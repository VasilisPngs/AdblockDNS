const VERSION = "dev";
const CACHE = `adblock-${VERSION}`;

const SHELL = [
  "/",
  "/manifest.webmanifest",
  "/app/styles.css",
  "/app/main.js",
  "/app/dom.js",
  "/app/ui.js",
  "/app/shapes.js",
  "/app/shell.js",
  "/app/format.js",
  "/app/theme.js",
  "/app/router.js",
  "/app/store.js",
  "/app/storage.js",
  "/app/report.js",
  "/app/views/home.js",
  "/app/views/log.js",
  "/app/views/protection.js",
  "/app/views/settings.js",
  "/icons/icon.svg",
  "/fonts/google-sans-latin.woff2",
  "/fonts/google-sans-latin-ext.woff2",
  "/fonts/google-sans-greek.woff2"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.addRoutes([
    { condition: { urlPattern: "/api/*" }, source: "network" },
    { condition: { urlPattern: "/cdn-cgi/*" }, source: "network" },
    { condition: { urlPattern: "/dns-query*" }, source: "network" },
    { condition: { urlPattern: "/profile.mobileconfig" }, source: "network" },
    // WebKit skips soft SW updates when a navigation static route names a cache.
    { condition: { urlPattern: "/?" }, source: "cache" },
    { condition: { urlPattern: "/app/*" }, source: { cacheName: CACHE } },
    { condition: { urlPattern: "/fonts/*" }, source: { cacheName: CACHE } },
    { condition: { urlPattern: "/icons/icon.svg" }, source: { cacheName: CACHE } },
    { condition: { urlPattern: "/manifest.webmanifest" }, source: { cacheName: CACHE } }
  ]);
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: "no-cache" }))))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

async function shellFirst(request, key) {
  const cached = await caches.match(key, { cacheName: CACHE });
  if (cached) return cached;
  try {
    return await fetch(request);
  } catch {
    return new Response("Offline", { status: 503, headers: { "content-type": "text/plain" } });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/cdn-cgi/")) return;
  if (url.pathname.startsWith("/dns-query") || url.pathname === "/profile.mobileconfig") return;
  event.respondWith(shellFirst(request, request.mode === "navigate" ? "/" : request));
});

const REPORT_LIMIT = 3;
let reported = 0;

function report(kind, message, detail) {
  const text = String(message == null ? "" : message).slice(0, 300).trim();
  if (!text || reported >= REPORT_LIMIT) return;
  reported += 1;
  fetch("/api/report", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, message: text, stack: String(detail || "").slice(0, 1000), route: "/sw" })
  }).catch(() => {});
}

self.addEventListener("error", (event) => {
  report("sw-error", event.message, `${event.filename}:${event.lineno}`);
});

self.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  report("sw-rejection", reason && reason.message ? reason.message : String(reason), reason && reason.stack);
});
