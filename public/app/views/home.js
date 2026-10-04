import { el, toast, switchInput } from "../dom.js";
import { currentState, saveSettings } from "../api.js";
import { renderLog } from "./log.js";

function paint(label, input, enabled) {
  label.textContent = enabled ? "Protection is enabled" : "Protection is disabled";
  input.checked = enabled;
}

export function renderHome(container) {
  const state = currentState();
  if (!state) return;
  const { settings } = state;
  const label = el("span", { class: "switch-label grow" });
  const input = switchInput(settings.enabled, async (next) => {
    paint(label, input, next);
    try {
      await saveSettings({ enabled: next });
    } catch {
      paint(label, input, currentState().settings.enabled);
      toast("Something went wrong.");
    }
  });
  paint(label, input, settings.enabled);
  container.append(el("h1", { text: "Home" }));
  container.append(el("div", { class: "card tight home-switch" }, [el("label", { class: "switch" }, [label, input])]));
  renderLog(container);
}

export function updateHome(container) {
  const state = currentState();
  const label = container.querySelector(".home-switch .switch-label");
  const input = container.querySelector(".home-switch .switch-input");
  if (!state || !label || !input) return false;
  paint(label, input, state.settings.enabled);
  return true;
}
