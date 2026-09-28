import { el, clear } from "./dom.js";
import { startShell, scrollViewTop, watchBars } from "./shell.js";
import { applyTheme, themeEvents } from "./theme.js";
import { currentRoute, startRouter } from "./router.js";
import { apiEvents, currentState, currentStatus, refresh } from "./api.js";
import { renderHome, updateHome } from "./views/home.js";
import { refreshLog } from "./views/log.js";
import { renderProtection } from "./views/protection.js";
import { renderSettings } from "./views/settings.js";

const view = document.getElementById("view");
const pill = document.getElementById("state-pill");
const tabs = [...document.querySelectorAll(".tab")];

const VIEWS = { home: renderHome, protection: renderProtection, settings: renderSettings };
const PILL_LABELS = { on: "Active", off: "Paused", loading: "Loading", failed: "Offline", auth: "Sign in" };
const PILL_STATE = { on: "idle", off: "pending", loading: "syncing", failed: "error", auth: "auth" };

let lastRoute = "";

function isEditing() {
  const active = document.activeElement;
  return Boolean(active) && view.contains(active) && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
}

function paintPill() {
  const status = currentStatus();
  pill.textContent = PILL_LABELS[status] || PILL_LABELS.loading;
  pill.dataset.status = PILL_STATE[status] || "idle";
}

function signIn() {
  location.href = `/?signin=${Date.now()}`;
}

function signInCard() {
  return el("div", { class: "card" }, [
    el("h2", { text: "Sign in" }),
    el("div", { class: "tiny", text: "The dashboard is private. Your devices keep resolving DNS either way." }),
    el("button", { class: "btn primary", type: "button", text: "Sign in", onclick: signIn })
  ]);
}

function offlineCard() {
  return el("div", { class: "card" }, [
    el("h2", { text: "Offline" }),
    el("div", { class: "tiny", text: "The dashboard could not load." }),
    el("button", { class: "btn primary", type: "button", text: "Try again", onclick: () => refresh().catch(() => {}) })
  ]);
}

function render(force = false) {
  if (!force && isEditing()) return;
  watchBars();
  const route = currentRoute();
  for (const tab of tabs) tab.setAttribute("aria-current", tab.dataset.route === route ? "page" : "false");
  if (!force && route === "home" && lastRoute === "home" && currentStatus() !== "auth" && updateHome(view)) return;
  clear(view);
  if (currentStatus() === "auth") {
    view.append(signInCard());
    return;
  }
  if (!currentState() && currentStatus() === "failed") {
    view.append(offlineCard());
    return;
  }
  VIEWS[route](view);
  if (route !== lastRoute) {
    lastRoute = route;
    view.classList.remove("enter");
    void view.offsetWidth;
    view.classList.add("enter");
    scrollViewTop();
  }
}

pill.addEventListener("click", () => {
  if (currentStatus() === "auth") signIn();
  else refresh().then(refreshLog).catch(() => {});
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh().then(refreshLog).catch(() => {});
});

async function boot() {
  startShell();
  if (new URL(location.href).searchParams.has("signin")) history.replaceState({}, "", location.pathname);
  applyTheme();
  apiEvents.addEventListener("changed", () => render());
  apiEvents.addEventListener("status", () => {
    paintPill();
    render();
  });
  themeEvents.addEventListener("changed", () => render(true));
  startRouter(() => render());
  paintPill();
  await refresh().catch(() => {});
  setInterval(() => {
    if (document.visibilityState === "visible" && currentRoute() === "home") refresh().catch(() => {});
  }, 60000);
}

boot();
