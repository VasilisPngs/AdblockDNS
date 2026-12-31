import { checkAccess } from "./access.js";
import { handleDns, json } from "./doh.js";
import {
  handleState,
  handleSettings,
  handleRules,
  handleLog,
  handleDevices,
  handleSources,
  handleReport,
  handleProfile,
  logError,
  runScheduled
} from "./api.js";

const API = {
  "/api/state": { method: "GET", handler: handleState },
  "/api/settings": { method: "POST", handler: handleSettings },
  "/api/rules": { method: "ANY", handler: handleRules },
  "/api/log": { method: "GET", handler: handleLog },
  "/api/devices": { method: "POST", handler: handleDevices },
  "/api/sources": { method: "POST", handler: handleSources },
  "/api/report": { method: "POST", handler: handleReport }
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const dns = url.pathname.match(/^\/dns-query\/([0-9a-f]{8,64})$/);
    if (dns) {
      if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      try {
        return await handleDns(request, env, ctx, url, dns[1]);
      } catch (error) {
        console.error(JSON.stringify({ dns_failed: String(error && error.message).slice(0, 200) }));
        return json({ error: "dns_failed" }, 500);
      }
    }
    if (url.pathname === "/dns-query" || url.pathname.startsWith("/dns-query/")) return json({ error: "unknown_device" }, 403);

    if (url.pathname === "/api/signin") return Response.redirect(new URL("/", url));
    const route = Object.hasOwn(API, url.pathname) ? API[url.pathname] : null;
    if (route || url.pathname === "/profile.mobileconfig") {
      const site = request.headers.get("sec-fetch-site");
      if (request.method !== "GET" && site && site !== "same-origin") return json({ error: "cross_site" }, 403);
      const access = await checkAccess(request, url, env);
      if (access === "unavailable") return json({ error: "access_unavailable" }, 503);
      if (access !== "ok") return json({ error: "forbidden" }, 403);
      const expected = route ? route.method : "GET";
      if (expected !== "ANY" && request.method !== expected) {
        return json({ error: "method_not_allowed" }, 405);
      }
      try {
        return route ? await route.handler(request, env, ctx) : await handleProfile(env, url);
      } catch (error) {
        console.error(JSON.stringify({ api_failed: url.pathname, error: String(error && error.message).slice(0, 200) }));
        return json({ error: "request_failed" }, 500);
      }
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);

    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runScheduled(env, ctx, controller.scheduledTime).catch((error) =>
        logError({
          kind: "cron",
          message: String(error && error.message ? error.message : error),
          stack: error && error.stack,
          route: "/cron"
        })
      )
    );
  }
};
