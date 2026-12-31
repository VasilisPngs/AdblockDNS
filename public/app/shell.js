function installed() {
  return navigator.standalone === true;
}

function screenHeight() {
  const long = Math.max(screen.width, screen.height);
  const short = Math.min(screen.width, screen.height);
  if (innerWidth < short) return innerHeight;
  const landscape = screen.orientation?.type ? screen.orientation.type.startsWith("landscape") : innerWidth > innerHeight;
  return landscape ? short : long;
}

let viewport = "";

function syncViewport() {
  const host = document.getElementById("dialog-host");
  const view = visualViewport;
  const cover = Math.max(innerHeight, installed() ? screenHeight() : 0);
  const lift = Math.max(0, Math.round(cover - view.offsetTop - view.height));
  const next = `${cover}|${lift}`;
  if (next === viewport) return;
  viewport = next;
  host.style.setProperty("--keyboard", `${lift}px`);
}

let barFrame = 0;
let barDirty = true;
const topbar = document.querySelector(".topbar");
const barTitle = document.getElementById("bar-title");
const view = document.getElementById("view");

function paintBars() {
  barFrame = 0;
  const root = document.documentElement;
  if (root.classList.contains("locked")) return;
  const scrolled = scrollY > 0;
  const listBar = view.querySelector(".list-bar");
  const stuck = Boolean(listBar && scrolled && listBar.getBoundingClientRect().top <= topbar.getBoundingClientRect().bottom + 0.5);
  root.classList.toggle("scrolled", scrolled);
  if (listBar) listBar.classList.toggle("stuck", stuck);
  if (!barDirty) return;
  barDirty = false;
  const title = view.dataset.title || "";
  if (barTitle.textContent !== title) barTitle.textContent = title;
  const hasPageHead = Boolean(view.querySelector(":scope > .page-head"));
  if (hasPageHead) {
    barTitle.setAttribute("aria-hidden", "true");
    barTitle.removeAttribute("role");
    barTitle.removeAttribute("aria-level");
  } else {
    barTitle.removeAttribute("aria-hidden");
    if (title) {
      barTitle.setAttribute("role", "heading");
      barTitle.setAttribute("aria-level", "1");
    } else {
      barTitle.removeAttribute("role");
      barTitle.removeAttribute("aria-level");
    }
  }
}

function scheduleBars() {
  if (!barFrame) barFrame = requestAnimationFrame(paintBars);
}

export function watchBars() {
  barDirty = true;
  scheduleBars();
}

export function scrollViewTop() {
  scrollTo({ top: 0, behavior: "instant" });
}

export function startShell() {
  addEventListener("scroll", scheduleBars, { passive: true });
  addEventListener("pageunlocked", scheduleBars);
  requestAnimationFrame(() => setTimeout(syncViewport));
  visualViewport.addEventListener("resize", syncViewport);
  visualViewport.addEventListener("scroll", syncViewport);
}
