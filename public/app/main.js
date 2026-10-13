import { el, spinner } from "./dom.js";
import { startShell, scrollViewTop, watchBars, placeLens } from "./shell.js";
import { applyTheme, themeEvents } from "./theme.js";
import { currentRoute, navigation, startRouter } from "./router.js";
import { apiEvents, currentState, currentStatus, refresh } from "./api.js";
import { renderHome, updateHome } from "./views/home.js";
import { refreshLog } from "./views/log.js";
import { renderProtection } from "./views/protection.js";
import { renderSettings, renderDevice } from "./views/settings.js";

const view = document.getElementById("view");
const barLead = document.getElementById("bar-lead");
const barActions = document.getElementById("bar-actions");
const tabs = [...document.querySelectorAll(".tab")];

const VIEWS = { home: renderHome, protection: renderProtection, settings: renderSettings, device: renderDevice };
const DEPTH = { device: 1 };

const positions = new Map();
let lastKey = "";
let lastTab = "";
let deferredRender = false;
let pressing = false;

function isEditing() {
  const active = document.activeElement;
  if (view.querySelector(".swiping")) return true;
  return Boolean(active) && view.contains(active) && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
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

function paint(route) {
  view.replaceChildren();
  barLead.replaceChildren();
  barActions.replaceChildren();
  delete view.dataset.title;
  delete view.dataset.editing;
  if (currentStatus() === "auth") view.append(signInCard());
  else if (!currentState() && currentStatus() === "failed") view.append(offlineCard());
  else if (!currentState()) view.append(spinner());
  else VIEWS[route.name](view, route.params);
}

function render(force = false) {
  if (!force && isEditing()) {
    deferredRender = true;
    return;
  }
  deferredRender = false;
  const route = currentRoute();
  const key = `${route.name}:${route.params.id || ""}`;
  const { restore, animate } = navigation();
  for (const tab of tabs) tab.classList.toggle("current", tab.getAttribute("href") === route.tab);
  placeLens(animate);
  if (!force && key === lastKey && route.name === "home" && currentStatus() !== "auth" && updateHome(view)) {
    watchBars();
    return;
  }
  const changed = key !== lastKey;
  const from = DEPTH[lastKey.split(":")[0]] || 0;
  const to = DEPTH[route.name] || 0;
  const direction = animate && changed && route.tab === lastTab && from !== to ? (to > from ? "push" : "pop") : null;
  if (changed) positions.set(lastKey, scrollY);
  const update = () => {
    paint(route);
    if (changed) {
      lastKey = key;
      lastTab = route.tab;
      if (restore && positions.has(key)) scrollTo({ top: positions.get(key), behavior: "instant" });
      else scrollViewTop();
    }
    watchBars();
  };
  if (direction && document.startViewTransition && !document.documentElement.dataset.nav) {
    document.documentElement.dataset.nav = direction;
    const transition = document.startViewTransition(update);
    transition.finished.finally(() => delete document.documentElement.dataset.nav);
  } else {
    update();
  }
}

function renderDeferred() {
  setTimeout(() => {
    if (deferredRender && !pressing && !isEditing()) render();
  }, 0);
}

function release() {
  setTimeout(() => {
    pressing = false;
    renderDeferred();
  }, 0);
}

document.addEventListener("pointerdown", () => (pressing = true), true);
document.addEventListener("pointerup", release, true);
document.addEventListener("pointercancel", release, true);
view.addEventListener("focusout", renderDeferred);
view.addEventListener("swipeend", renderDeferred);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh().then(refreshLog).catch(() => {});
});

async function boot() {
  startShell();
  if (new URL(location.href).searchParams.has("signin")) history.replaceState({}, "", location.pathname);
  applyTheme();
  apiEvents.addEventListener("changed", () => render());
  apiEvents.addEventListener("status", () => render());
  themeEvents.addEventListener("changed", () => render(true));
  startRouter(() => render(true));
  await refresh().catch(() => {});
  setInterval(() => {
    if (document.visibilityState === "visible" && currentRoute().name === "home") refresh().catch(() => {});
  }, 60000);
}

boot();
