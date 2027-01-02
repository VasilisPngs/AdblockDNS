import { el, startTooltips, startArrowKeys, keepFocus } from "./dom.js";
import { loading, emptyState, setFab, closeDialogs } from "./ui.js";
import { startShell, scrollViewTop, watchBars } from "./shell.js";
import { applyTheme } from "./theme.js";
import { currentRoute, navigation, startRouter } from "./router.js";
import { storeEvents, currentState, currentStatus, refresh } from "./store.js";
import { renderHome, updateHome } from "./views/home.js";
import { refreshLog, stopLog } from "./views/log.js";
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
  return Boolean(active) && view.contains(active) && active.matches("input:not([type=checkbox],[type=radio]), textarea");
}

const hasDialog = () => Boolean(document.querySelector("dialog[open]:not(.retint)"));

function signIn() {
  location.href = "/api/signin";
}

function signInCard() {
  const state = emptyState("shield", "Sign in", "Your devices keep using Adblock DNS while you're signed out", el("button", { class: "btn", type: "button", text: "Sign in", onclick: signIn }));
  state.classList.add("page");
  return state;
}

function offlineCard() {
  const state = emptyState("warning", "Couldn't load dashboard", "Check your connection and try again", el("button", { class: "btn", type: "button", text: "Try again", onclick: () => refresh().catch(() => {}) }));
  state.classList.add("page");
  return state;
}

function paint(route) {
  view.replaceChildren();
  barLead.replaceChildren();
  barActions.replaceChildren();
  setFab(null);
  delete view.dataset.title;
  if (currentStatus() === "auth") view.append(signInCard());
  else if (!currentState() && currentStatus() === "failed") view.append(offlineCard());
  else if (!currentState()) view.append(loading());
  else VIEWS[route.name](view, route.params);
}

function render(force = false) {
  const route = currentRoute();
  const key = `${route.name}:${route.params.id || ""}`;
  if (!force && (isEditing() || pressing || hasDialog())) {
    deferredRender = true;
    if (key === lastKey) return;
  }
  deferredRender = false;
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
    stopLog();
    closeDialogs();
    positions.set(lastKey, scrollY);
  }
  if (activeTransition) {
    activeTransition.skipTransition();
    activeTransition = null;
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
    const transition = document.startViewTransition({ update, types: [direction] });
    activeTransition = transition;
    transition.ready.catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      if (activeTransition === transition) activeTransition = null;
    });
  } else {
    update();
  }
}

function renderDeferred() {
  setTimeout(() => {
    if (deferredRender && !pressing && !isEditing() && !hasDialog()) render();
  }, 0);
}

let releaseTimer = 0;

function release() {
  clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = 0;
    pressing = false;
    renderDeferred();
  }, 0);
}

document.addEventListener("pointerdown", (event) => {
  if (event.button === 0) {
    clearTimeout(releaseTimer);
    releaseTimer = 0;
    pressing = true;
  }
}, true);
document.addEventListener("pointerup", release, true);
document.addEventListener("pointercancel", release, true);
document.addEventListener("contextmenu", release, true);
addEventListener("blur", release);
addEventListener("dialogclosed", renderDeferred);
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
  let replacing = Boolean(navigator.serviceWorker.controller);
  let updated = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (replacing) updated = true;
    else replacing = true;
  });
  navigator.serviceWorker.ready.then((registration) => {
    let checkedAt = Date.now();
    addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (updated && !isEditing() && !hasDialog()) return location.reload();
      if (Date.now() - checkedAt < UPDATE_CHECK_MS) return;
      checkedAt = Date.now();
      registration.update().catch(() => {});
    });
  });
  navigator.serviceWorker.register(swScriptUrl()).catch(() => {});
}

async function boot() {
  startShell();
  startTooltips();
  startArrowKeys();
  applyTheme();
  storeEvents.addEventListener("changed", () => render());
  storeEvents.addEventListener("status", () => render());
  startRouter(() => render(true));
  watchServiceWorker();
  await refresh().catch(() => {});
  setInterval(() => {
    if (document.visibilityState === "visible" && currentRoute().name === "home") refresh().then(refreshLog).catch(() => {});
  }, 60000);
}

boot();
