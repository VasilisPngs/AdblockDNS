import { el, snackbar, switchInput, icon, breakable, loading, openDialog, chooseDialog } from "../dom.js";
import { currentState, saveSettings, diagnose, setRule } from "../api.js";
import { renderLog, refreshLog } from "./log.js";

const textButton = (text, onclick) => el("button", { class: "btn text", type: "button", text, onclick });

function allowButton(name) {
  const button = el("button", {
    class: "btn tonal",
    type: "button",
    text: "Allow",
    ariaLabel: `Allow ${name}`,
    onclick: async () => {
      button.disabled = true;
      try {
        await setRule(name, "allow");
        button.textContent = "Allowed";
        refreshLog();
      } catch {
        button.disabled = false;
        snackbar("Something went wrong.");
      }
    }
  });
  return button;
}

function findings(blocked, likely) {
  if (blocked === 0) return [el("p", { text: "Nothing was blocked on this device in the last 5 minutes." })];
  if (likely.length === 0) return [el("p", { text: "None of the blocked domains looks like the cause." })];
  return [
    el(
      "div",
      { class: "list" },
      likely.map(({ name, reason }) =>
        el("div", { class: "list-item" }, [
          icon("block"),
          el("span", { class: "grow" }, [el("div", { class: "log-name" }, breakable(name)), el("div", { class: "supporting", text: reason })]),
          allowButton(name)
        ])
      )
    )
  ];
}

function checkDevice(device) {
  openDialog((close) => {
    const body = el("div", { class: "diagnosis" });
    const check = async () => {
      body.replaceChildren(loading());
      try {
        const { blocked, likely } = await diagnose(device.created_at);
        body.replaceChildren(...findings(blocked, likely));
      } catch {
        body.replaceChildren(el("p", { text: "Couldn't check. Try again." }));
      }
    };
    check();
    return [
      el("h2", { text: "Something not working?" }),
      el("p", { text: `Blocked domains on ${device.name} in the last 5 minutes. Open the app or site again before you check.` }),
      body,
      el("div", { class: "dialog-actions" }, [textButton("Check again", check), textButton("Close", close)])
    ];
  });
}

async function troubleshoot() {
  const { devices = [], settings } = currentState();
  if (!settings.logEnabled) return snackbar("Turn on query logging in Settings first.");
  if (devices.length === 0) return snackbar("Add a device in Settings first.");
  const recent = [...devices].sort((a, b) => (b.last_seen_at || 0) - (a.last_seen_at || 0));
  const chosen = devices.length === 1 ? devices[0].created_at : await chooseDialog("Which device?", recent.map((item) => ({ value: item.created_at, label: item.name })), null);
  const device = devices.find((item) => item.created_at === chosen);
  if (device) checkDevice(device);
}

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
  container.append(
    el("label", { class: "main-switch" }, [label, input]),
    el(
      "div",
      { class: "list" },
      el("button", { class: "list-item action", type: "button", onclick: troubleshoot }, [
        icon("troubleshoot"),
        el("span", { class: "grow" }, [el("div", { text: "Something not working?" }), el("div", { class: "supporting", text: "Find the blocked domain behind it" })])
      ])
    )
  );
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
