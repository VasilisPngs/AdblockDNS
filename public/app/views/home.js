import { el, toast } from "../dom.js";
import { currentState, saveSettings } from "../api.js";
import { renderLog } from "./log.js";

function paint(label, track, enabled) {
  label.textContent = enabled ? "Protection is enabled" : "Protection is disabled";
  track.setAttribute("aria-checked", enabled ? "true" : "false");
}

export function renderHome(container) {
  const state = currentState();
  if (!state) return;
  const { settings } = state;
  const label = el("div", { class: "switch-label grow" });
  const track = el(
    "button",
    {
      class: "switch-track",
      type: "button",
      role: "switch",
      "aria-label": "Protection",
      onclick: async () => {
        const next = track.getAttribute("aria-checked") !== "true";
        paint(label, track, next);
        try {
          await saveSettings({ enabled: next });
        } catch {
          paint(label, track, currentState().settings.enabled);
          toast("Something went wrong.");
        }
      }
    },
    [el("span", { class: "switch-knob" })]
  );
  paint(label, track, settings.enabled);
  container.append(el("div", { class: "card tight home-switch" }, [el("div", { class: "switch" }, [label, track])]));
  renderLog(container);
}

export function updateHome(container) {
  const state = currentState();
  const label = container.querySelector(".home-switch .switch-label");
  const track = container.querySelector(".home-switch .switch-track");
  if (!state || !label || !track) return false;
  paint(label, track, state.settings.enabled);
  return true;
}
