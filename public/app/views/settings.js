import { el, icon, iconButton, snackbar, confirmDialog, chooseDialog, promptDialog, guarded, switchInput, breakable, emptyState } from "../dom.js";
import { goBack } from "../router.js";
import { relativeTime } from "../format.js";
import { themeMode, themeModes, setTheme } from "../theme.js";
import { currentState, saveSettings, addDevice, renameDevice, removeDevice } from "../api.js";

const installsProfiles = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const barLead = document.getElementById("bar-lead");

const section = (title, content, note) => el("section", { class: "group" }, [title ? el("h2", { text: title }) : null, content, note]);

const lines = (label, detail) => el("span", { class: "grow" }, [el("div", { text: label }), detail ? el("div", { class: "supporting", text: detail }) : null]);

const action = (symbol, label, onclick) => el("button", { class: "list-item action", type: "button", onclick }, [icon(symbol), el("span", { class: "grow", text: label })]);

function lastQuery(device) {
  return device.last_seen_at ? `Last query ${relativeTime(device.last_seen_at)}` : "Never used";
}

export function renderDevice(container, params) {
  barLead.append(iconButton("back", "Back", () => goBack("/settings")));
  const state = currentState();
  if (!state) return;
  const device = state.devices.find((item) => String(item.created_at) === params.id);
  if (!device) {
    const missing = emptyState("device", "Device not found", "It may have been removed on another device.");
    missing.classList.add("page");
    container.append(missing);
    return;
  }
  const url = `https://${state.host}/dns-query/${device.token}`;
  const masked = `https://${state.host}/dns-query/${"•".repeat(8)}${device.token.slice(-5)}`;
  const value = el("span", { class: "grow" }, breakable(masked));
  let shown = false;
  const toggle = action("show", "Show address", () => {
    shown = !shown;
    value.replaceChildren(...breakable(shown ? url : masked));
    toggle.replaceChildren(icon(shown ? "hide" : "show"), el("span", { class: "grow", text: shown ? "Hide address" : "Show address" }));
  });
  const copy = action("copy", "Copy address", async () => {
    try {
      await navigator.clipboard.writeText(url);
      snackbar("Copied");
    } catch {
      snackbar(url);
    }
  });
  const rename = guarded(async () => {
    const name = await promptDialog("Rename device", device.name, { label: "Name", action: "Save", cancel: "Cancel", required: true });
    if (!name) return;
    try {
      await renameDevice(device.token, name);
    } catch {
      snackbar("Something went wrong.");
    }
  });
  const remove = guarded(async () => {
    if (!(await confirmDialog("Remove device", `"${device.name}" stops resolving through this app.`, "Remove", "Cancel"))) return;
    goBack("/settings");
    try {
      await removeDevice(device.token);
    } catch {
      snackbar("Something went wrong.");
    }
  });

  container.dataset.title = device.name;
  container.append(
    section(
      "DNS address",
      el("div", { class: "list" }, [
        el("div", { class: "list-item" }, value),
        toggle,
        copy,
        installsProfiles && el("a", { class: "list-item action", href: `/profile.mobileconfig?device=${device.created_at}` }, [icon("download"), el("span", { class: "grow", text: "Install Apple profile" })])
      ])
    ),
    section("Device", el("div", { class: "list" }, [action("pencil", "Rename", rename), action("trash", "Remove device", remove)]))
  );
}

function devicesGroup(state) {
  const list = el("div", { class: "list" });
  if (state.devices.length === 0) list.append(emptyState("device", "No devices yet", "Each device gets its own DNS address."));
  for (const device of state.devices) {
    list.append(el("a", { class: "list-item action", href: `/settings/devices/${device.created_at}`, "data-link": "" }, [lines(device.name, lastQuery(device)), icon("chevron")]));
  }
  const add = guarded(async () => {
    const name = await promptDialog("Add device", "", { label: "Name", action: "Add", cancel: "Cancel", required: true });
    if (!name) return;
    try {
      await addDevice(name);
    } catch {
      snackbar("Something went wrong.");
    }
  });
  list.append(el("button", { class: "list-item action add", type: "button", onclick: add }, [icon("add"), el("span", { class: "grow", text: "Add device" })]));
  return section("Devices", list);
}

function themeRow() {
  const label = (mode) => ({ system: "System default", light: "Light", dark: "Dark" })[mode];
  const options = themeModes().map((mode) => ({ value: mode, label: label(mode) }));
  const value = el("div", { class: "supporting", text: label(themeMode()) });
  return el(
    "button",
    {
      class: "list-item action",
      type: "button",
      onclick: async () => {
        const next = await chooseDialog("Theme", options, themeMode());
        if (!next || next === themeMode()) return;
        value.textContent = label(next);
        setTheme(next);
      }
    },
    el("span", { class: "grow" }, [el("div", { text: "Theme" }), value])
  );
}

export function renderSettings(container) {
  const state = currentState();
  if (!state) return;
  const logging = switchInput(state.settings.logEnabled, async (next) => {
    try {
      await saveSettings({ logEnabled: next }, true);
    } catch {
      logging.checked = currentState().settings.logEnabled;
      snackbar("Something went wrong.");
    }
  });
  container.dataset.title = "Settings";
  container.append(
    section("Appearance", el("div", { class: "list" }, themeRow())),
    section("Privacy", el("div", { class: "list" }, el("label", { class: "list-item" }, [lines("Log DNS queries", "Kept for 24 hours, then deleted automatically."), logging]))),
    devicesGroup(state)
  );
}
