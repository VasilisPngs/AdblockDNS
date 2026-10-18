import { el, snackbar, switchInput } from "../dom.js";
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
  const label = el("span", { class: "grow" });
  const input = switchInput(settings.enabled, async (next) => {
    paint(label, input, next);
    try {
      await saveSettings({ enabled: next });
    } catch {
      paint(label, input, currentState().settings.enabled);
      snackbar("Something went wrong.");
    }
  });
  paint(label, input, settings.enabled);
  container.dataset.title = "Home";
  container.append(el("label", { class: "main-switch" }, [label, input]));
  renderLog(container);
}

export function updateHome(container) {
  const state = currentState();
  const label = container.querySelector(".main-switch > span");
  const input = container.querySelector(".main-switch > .switch");
  if (!state || !label || !input) return false;
  paint(label, input, state.settings.enabled);
  return true;
}
