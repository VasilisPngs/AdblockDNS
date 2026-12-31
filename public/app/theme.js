import { readLocal, writeLocal } from "./storage.js";

const STORAGE_KEY = "adblock.theme";
const MODES = ["system", "light", "dark"];
const COLORS = { light: "#faf9fe", dark: "#0d0e12" };

const query = matchMedia("(prefers-color-scheme: light)");

function detect() {
  const stored = readLocal(STORAGE_KEY);
  return MODES.includes(stored) ? stored : "system";
}

let current = detect();

export const themeMode = () => current;
export const themeModes = () => [...MODES];
const resolvedTheme = () => (current === "system" ? (query.matches ? "light" : "dark") : current);

let applied = false;
let retintQueued = false;

export function applyTheme() {
  document.head.querySelector('meta[name="color-scheme"]').content = current === "system" ? "light dark" : current === "light" ? "light only" : "dark";
  for (const stale of document.head.querySelectorAll('meta[name="theme-color"][media]')) stale.remove();
  let meta = document.head.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  meta.content = COLORS[resolvedTheme()];
  if (applied || current !== "system") {
    if (document.querySelector("dialog[open]:not(.retint)")) {
      if (!retintQueued) {
        retintQueued = true;
        addEventListener(
          "dialogclosed",
          () => {
            retintQueued = false;
            window.retint();
          },
          { once: true }
        );
      }
    } else {
      window.retint();
    }
  }
  applied = true;
}

export function setTheme(next) {
  if (!MODES.includes(next) || next === current) return;
  current = next;
  writeLocal(STORAGE_KEY, next);
  applyTheme();
}

query.addEventListener("change", () => {
  if (current === "system") applyTheme();
});
