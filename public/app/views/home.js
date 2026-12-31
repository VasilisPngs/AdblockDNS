import { el, iconButton, guarded } from "../dom.js";
import { chooseDialog, snackbar, switchInput, pageHead } from "../ui.js";
import { currentState, saveSettings, refresh } from "../store.js";
import { renderLog } from "./log.js";

const barActions = document.getElementById("bar-actions");

const PAUSE_OPTIONS = [
  { value: "5", label: "5 minutes" },
  { value: "15", label: "15 minutes" },
  { value: "60", label: "1 hour" }
];

let pauseTimer = 0;

function pauseNote(until) {
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  return minutes === 1 ? "Resumes in 1 minute" : `Resumes in ${minutes} minutes`;
}

function paintAction(active) {
  if (active === Boolean(barActions.firstElementChild)) return;
  barActions.replaceChildren();
  if (!active) return;
  barActions.append(
    iconButton(
      "pauseFilled",
      "Pause protection",
      guarded(async () => {
        const picked = await chooseDialog("Pause protection", PAUSE_OPTIONS, null, { action: "Pause" });
        if (!picked) return;
        try {
          await saveSettings({ pauseMinutes: Number(picked) });
        } catch {
          snackbar("Something went wrong");
        }
      })
    )
  );
}

function paint(label, note, input, settings) {
  clearTimeout(pauseTimer);
  const paused = Boolean(settings.enabled && settings.pausedUntil > Date.now());
  const active = Boolean(settings.enabled && !paused);
  label.textContent = paused ? "Protection is paused" : active ? "Protection is on" : "Protection is off";
  note.textContent = paused ? pauseNote(settings.pausedUntil) : "";
  note.hidden = !paused;
  input.checked = active;
  paintAction(active);
  if (paused) {
    const remaining = settings.pausedUntil - Date.now();
    pauseTimer = setTimeout(() => {
      if (!label.isConnected) return;
      paint(label, note, input, currentState().settings);
      if (settings.pausedUntil <= Date.now()) refresh().catch(() => {});
    }, Math.min(15000, Math.max(500, remaining + 200)));
  }
}

export function renderHome(container) {
  const state = currentState();
  if (!state) return;
  const { settings } = state;
  const title = el("div");
  const note = el("div", { class: "supporting", hidden: true });
  const label = el("span", { class: "grow" }, [title, note]);
  const input = switchInput(Boolean(settings.enabled && !(settings.pausedUntil > Date.now())), async (next) => {
    input.disabled = true;
    paint(title, note, input, { ...currentState().settings, enabled: next, pausedUntil: 0 });
    try {
      await saveSettings({ enabled: next });
    } catch {
      paint(title, note, input, currentState().settings);
      snackbar("Something went wrong");
    } finally {
      input.disabled = false;
    }
  });
  paint(title, note, input, settings);
  const lead = el("div", { class: "pane-fixed home-lead" }, el("label", { class: "main-switch" }, [label, input]));
  const main = el("div", { class: "pane-main" });
  container.dataset.title = "Adblock";
  container.append(pageHead("Adblock"), el("div", { class: "panes" }, [lead, main]));
  renderLog(main, lead);
}

export function updateHome(container) {
  const state = currentState();
  const title = container.querySelector(".main-switch > .grow > div:first-child");
  const note = container.querySelector(".main-switch > .grow > .supporting");
  const input = container.querySelector(".main-switch > .switch");
  if (!state || !title || !note || !input) return false;
  paint(title, note, input, state.settings);
  return true;
}
