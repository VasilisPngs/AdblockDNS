import { report } from "./report.js";

const TIMEOUT_MS = 15000;

export const storeEvents = new EventTarget();

let state = null;
let status = "loading";

export const currentState = () => state;
export const currentStatus = () => status;

function setStatus(next, notify = true) {
  if (status === next) return;
  status = next;
  if (notify) storeEvents.dispatchEvent(new CustomEvent("status"));
}

async function call(path, options = {}) {
  const route = path.split("?")[0];
  const { signal: callerSignal, ...rest } = options;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout;
  let response;
  try {
    response = await fetch(path, {
      ...rest,
      headers: rest.body ? { "content-type": "application/json" } : undefined,
      redirect: "manual",
      cache: "no-store",
      signal
    });
  } catch (error) {
    if (!callerSignal?.aborted) report("network", `${route} unreachable`, error.message);
    throw error;
  }
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
    setStatus("auth");
    const error = new Error("auth_required");
    error.code = "auth";
    throw error;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status >= 500) report("api", `${response.status} ${route}`, "");
    const error = new Error(payload.error || `http_${response.status}`);
    error.code = payload.error || `http_${response.status}`;
    throw error;
  }
  return payload;
}

const isActive = (settings) => Boolean(settings.enabled && !(settings.pausedUntil > Date.now()));

export async function refresh(quiet = false) {
  try {
    state = await call("/api/state");
    setStatus(isActive(state.settings) ? "on" : "off", false);
    if (!quiet) storeEvents.dispatchEvent(new CustomEvent("changed"));
    return state;
  } catch (error) {
    if (error.code !== "auth") setStatus("failed");
    throw error;
  }
}

export async function saveSettings(patch, quiet = false) {
  const result = await call("/api/settings", { method: "POST", body: JSON.stringify(patch) });
  if (state) state.settings = result.settings;
  setStatus(isActive(result.settings) ? "on" : "off", quiet);
  if (!quiet) storeEvents.dispatchEvent(new CustomEvent("changed"));
  return result.settings;
}

export function loadLog(params, signal) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value) query.set(key, value);
  return call(`/api/log?${query.toString()}`, signal ? { signal } : {});
}

export async function setSource(url, name) {
  await call("/api/sources", { method: "POST", body: JSON.stringify({ url, name }) });
  await refresh();
}

export async function removeSource(url) {
  await call("/api/sources", { method: "POST", body: JSON.stringify({ action: "remove", url }) });
  await refresh();
}

export function refreshSources() {
  return call("/api/sources", { method: "POST", body: JSON.stringify({ action: "refresh" }) });
}

let rules = null;

export const cachedRules = () => rules;

export async function loadRules() {
  const result = await call("/api/rules");
  rules = result.rules;
  return result;
}

export async function setRule(host, action) {
  const normalized = String(host || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  await call("/api/rules", { method: "POST", body: JSON.stringify({ host: normalized, action }) });
  if (!rules) return;
  rules = rules.filter((rule) => rule.host !== normalized);
  if (action !== "remove") rules = [{ host: normalized, action, created_at: Date.now() }, ...rules];
}

export async function addDevice(name) {
  const { token } = await call("/api/devices", { method: "POST", body: JSON.stringify({ name }) });
  const next = await refresh();
  return next.devices.find((device) => device.token === token) || null;
}

export async function renameDevice(token, name) {
  await call("/api/devices", { method: "POST", body: JSON.stringify({ action: "rename", token, name }) });
  await refresh();
}

export async function removeDevice(token, quiet = false) {
  await call("/api/devices", { method: "POST", body: JSON.stringify({ action: "remove", token }) });
  await refresh(quiet);
}
