import { el, icon, toast, confirmAction, promptSheet, guarded, switchInput, breakable, emptyState } from "../dom.js";
import { navigate, goBack } from "../router.js";
import { relativeTime } from "../format.js";
import { themeMode, themeModes, setTheme } from "../theme.js";
import { currentState, saveSettings, addDevice, renameDevice, removeDevice } from "../api.js";

const installsProfiles = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const barLead = document.getElementById("bar-lead");

function lastQuery(device) {
  return device.last_seen_at ? `Last query ${relativeTime(device.last_seen_at)}` : "Never used";
}

export function renderDevice(container, params) {
  barLead.append(el("button", { class: "bar-btn", type: "button", onclick: () => goBack("/settings") }, icon("back")));
  const state = currentState();
  if (!state) return;
  const device = state.devices.find((item) => String(item.created_at) === params.id);
  if (!device) {
    container.append(el("div", { class: "empty", text: "Device not found." }));
    return;
  }
  const url = `https://${state.host}/dns-query/${device.token}`;
  const masked = `https://${state.host}/dns-query/${"•".repeat(8)}${device.token.slice(-5)}`;
  const value = el("span", { class: "grow" }, breakable(masked));
  let shown = false;
  const toggle = el("button", {
    class: "list-item list-add",
    type: "button",
    text: "Show address",
    onclick: () => {
      shown = !shown;
      value.replaceChildren(...breakable(shown ? url : masked));
      toggle.textContent = shown ? "Hide address" : "Show address";
    }
  });
  const copy = el("button", {
    class: "list-item list-add",
    type: "button",
    text: "Copy address",
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast("Copied");
      } catch {
        toast(url);
      }
    }
  });
  const rename = guarded(async () => {
    const name = await promptSheet("Rename device", device.name, { required: true });
    if (!name || name === device.name) return;
    try {
      await renameDevice(device.token, name);
    } catch {
      toast("Something went wrong.");
    }
  });
  const remove = guarded(async (event) => {
    const confirmed = await confirmAction(event.currentTarget, "Remove device", `"${device.name}" stops resolving through this app.`, "Remove");
    if (!confirmed) return;
    goBack("/settings");
    try {
      await removeDevice(device.token);
    } catch {
      toast("Something went wrong.");
    }
  });

  container.dataset.title = device.name;
  container.append(
    el("section", { class: "group" }, [
      el("div", { class: "card flush" }, [
        el("div", { class: "list-item" }, [
          el("span", { text: "Last query" }),
          el("span", { class: "row-value", text: device.last_seen_at ? relativeTime(device.last_seen_at) : "Never" })
        ])
      ])
    ]),
    el("section", { class: "group" }, [
      el("h2", { text: "DNS address" }),
      el("div", { class: "card flush" }, [
        el("div", { class: "list-item" }, value),
        toggle,
        copy,
        installsProfiles && el("a", { class: "list-item list-add", href: `/profile.mobileconfig?device=${device.created_at}`, text: "Install Apple profile" })
      ])
    ]),
    el("section", { class: "group" }, [
      el("div", { class: "card flush" }, [el("button", { class: "list-item list-add", type: "button", text: "Rename", onclick: rename })])
    ]),
    el("section", { class: "group" }, [
      el("div", { class: "card flush" }, [el("button", { class: "list-item list-add danger", type: "button", text: "Remove device", onclick: remove })])
    ])
  );
}

function devicesGroup(state) {
  const list = el("div", { class: "list" });
  if (state.devices.length === 0) list.append(emptyState("device", "No devices yet", "Each device gets its own DNS address."));
  for (const device of state.devices) {
    list.append(
      el("button", { class: "list-item list-link", type: "button", onclick: () => navigate(`/settings/devices/${device.created_at}`) }, [
        el("span", { class: "grow" }, [el("div", { text: device.name }), el("div", { class: "tiny", text: lastQuery(device) })]),
        icon("chevron")
      ])
    );
  }
  const add = guarded(async () => {
    const name = await promptSheet("Add device", "", { placeholder: "Device name", required: true });
    if (!name) return;
    try {
      await addDevice(name);
    } catch {
      toast("Something went wrong.");
    }
  });
  return el("section", { class: "group" }, [
    el("h2", { text: "Devices" }),
    el("div", { class: "card flush" }, [list, el("button", { class: "list-add", type: "button", text: "Add device", onclick: add })])
  ]);
}

export function renderSettings(container) {
  const state = currentState();
  if (!state) return;
  const { settings } = state;

  container.append(el("h1", { text: "Settings" }));

  container.append(
    el("section", { class: "group" }, [
      el("h2", { text: "Appearance" }),
      el("div", { class: "card flush" }, [
        el("label", { class: "list-item" }, [
          el("span", { class: "grow", text: "Theme" }),
          el(
            "select",
            { class: "row-select", onchange: (event) => setTheme(event.target.value) },
            themeModes().map((mode) =>
              el("option", {
                value: mode,
                text: mode[0].toUpperCase() + mode.slice(1),
                selected: mode === themeMode()
              })
            )
          )
        ])
      ])
    ])
  );

  const logging = switchInput(settings.logEnabled, async (next) => {
    try {
      await saveSettings({ logEnabled: next }, true);
    } catch {
      logging.checked = currentState().settings.logEnabled;
      toast("Something went wrong.");
    }
  });

  container.append(
    el("section", { class: "group" }, [
      el("div", { class: "card tight" }, [el("label", { class: "switch" }, [el("span", { class: "grow", text: "Log DNS queries" }), logging])]),
      el("p", { class: "tiny group-note", text: "Kept for 24 hours, then deleted automatically." })
    ])
  );
  container.append(devicesGroup(state));
}
