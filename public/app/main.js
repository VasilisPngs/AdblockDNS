import { el, loading, emptyState, startTooltips, startArrowKeys, keepFocus, closeDialogs } from "./dom.js";
import { startShell, scrollViewTop, watchBars } from "./shell.js";
import { applyTheme } from "./theme.js";
import { currentRoute, navigation, startRouter } from "./router.js";
import { apiEvents, currentState, currentStatus, refresh } from "./api.js";
import { renderHome, updateHome } from "./views/home.js";
import { refreshLog } from "./views/log.js";
import { renderProtection } from "./views/protection.js";
import { renderSettings, renderDevice } from "./views/settings.js";

const app = document.getElementById("app");
const view = document.getElementById("view");
const barLead = document.getElementById("bar-lead");
const barActions = document.getElementById("bar-actions");
const tabs = [...document.querySelectorAll(".nav-item")];

const VIEWS = { home: renderHome, protection: renderProtection, settings: renderSettings, device: renderDevice };
const DEPTH = { device: 1 };

const positions = new Map();
let lastKey = "";
let lastTab = "";
let deferredRender = false;
let pressing = false;
let activeTransition = null;

function isEditing() {
  const active = document.activeElement;
  return Boolean(active) && view.contains(active) && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName);
}

function signIn() {
  location.href = "/api/signin";
}

function signInCard() {
  const state = emptyState("shield", "Sign in", "The dashboard is private. Your devices keep resolving DNS either way.", el("button", { class: "btn", type: "button", text: "Sign in", onclick: signIn }));
  state.classList.add("page");
  return state;
}

function offlineCard() {
  const state = emptyState("warning", "Offline", "The dashboard could not load", el("button", { class: "btn", type: "button", text: "Try again", onclick: () => refresh().catch(() => {}) }));
  state.classList.add("page");
  return state;
}

function paint(route) {
  view.replaceChildren();
  barLead.replaceChildren();
  barActions.replaceChildren();
  delete view.dataset.title;
  if (currentStatus() === "auth") view.append(signInCard());
  else if (!currentState() && currentStatus() === "failed") view.append(offlineCard());
  else if (!currentState()) view.append(loading());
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
  for (const tab of tabs) {
    const current = tab.getAttribute("href") === route.tab;
    tab.classList.toggle("current", current);
    tab.ariaSelected = String(current);
    tab.tabIndex = current ? 0 : -1;
  }
  if (!force && key === lastKey && route.name === "home" && currentStatus() !== "auth" && updateHome(view)) {
    watchBars();
    return;
  }
  const changed = key !== lastKey;
  const from = DEPTH[lastKey.split(":")[0]] || 0;
  const to = DEPTH[route.name] || 0;
  const lateral = from !== to ? (to > from ? "push" : "pop") : null;
  const direction = animate && changed && lastTab ? (route.tab === lastTab ? lateral : "tab") : null;
  if (changed) {
    closeDialogs();
    positions.set(lastKey, scrollY);
  }
  if (activeTransition) {
    activeTransition.skipTransition();
    activeTransition = null;
    delete document.documentElement.dataset.nav;
  }
  const update = () => {
    if (changed) paint(route);
    else keepFocus(app, () => paint(route));
    if (changed) {
      lastKey = key;
      lastTab = route.tab;
      if (restore && positions.has(key)) scrollTo({ top: positions.get(key), behavior: "instant" });
      else scrollViewTop();
    }
    watchBars();
  };
  if (direction && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    document.documentElement.dataset.nav = direction;
    const transition = document.startViewTransition(update);
    activeTransition = transition;
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      if (activeTransition === transition) {
        activeTransition = null;
        delete document.documentElement.dataset.nav;
      }
    });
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

document.addEventListener("pointerdown", (event) => {
  if (event.button === 0) pressing = true;
}, true);
document.addEventListener("pointerup", release, true);
document.addEventListener("pointercancel", release, true);
document.addEventListener("contextmenu", release, true);
addEventListener("blur", release);
view.addEventListener("focusout", renderDeferred);

const TAB_KEYS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

document.querySelector(".navbar").addEventListener("keydown", (event) => {
  const index = tabs.indexOf(event.target);
  if (index < 0) return;
  if (event.key === " ") {
    event.preventDefault();
    return event.target.click();
  }
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : TAB_KEYS[event.key] ? (index + TAB_KEYS[event.key] + tabs.length) % tabs.length : -1;
  if (next < 0) return;
  event.preventDefault();
  tabs[next].focus();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh().then(refreshLog).catch(() => {});
});

const UPDATE_CHECK_MS = 60000;

function swScriptUrl() {
  if (!window.trustedTypes) return "/sw.js";
  return trustedTypes
    .createPolicy("sw", {
      createScriptURL: (url) => {
        if (url !== "/sw.js") throw new TypeError(url);
        return url;
      }
    })
    .createScriptURL("/sw.js");
}

function watchServiceWorker() {
  const replacing = Boolean(navigator.serviceWorker.controller);
  let updated = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (replacing) updated = true;
  });
  navigator.serviceWorker
    .register(swScriptUrl())
    .then((registration) => {
      let checkedAt = Date.now();
      addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
          if (updated && !isEditing() && !document.querySelector("dialog[open]")) location.reload();
          return;
        }
        if (Date.now() - checkedAt < UPDATE_CHECK_MS) return;
        checkedAt = Date.now();
        registration.update().catch(() => {});
      });
    })
    .catch(() => {});
}

async function boot() {
  startShell();
  startTooltips();
  startArrowKeys();
  applyTheme();
  apiEvents.addEventListener("changed", () => render());
  apiEvents.addEventListener("status", () => render());
  startRouter(() => render(true));
  await refresh().catch(() => {});
  setInterval(() => {
    if (document.visibilityState === "visible" && currentRoute().name === "home") refresh().then(refreshLog).catch(() => {});
  }, 60000);
  watchServiceWorker();
}

boot();
