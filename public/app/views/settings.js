import { el, icon, toast, openSheet, confirmSheet, promptSheet, guarded } from "../dom.js";
import { relativeTime } from "../format.js";
import { themeMode, themeModes, setTheme } from "../theme.js";
import { currentState, saveSettings, addDevice, renameDevice, removeDevice } from "../api.js";

const installsProfiles = /iPhone|iPad|Macintosh/.test(navigator.userAgent);

function lastQuery(device) {
  return device.last_seen_at ? `Last query ${relativeTime(device.last_seen_at)}` : "Never used";
}

function deviceSheet(device, host) {
  const url = `https://${host}/dns-query/${device.token}`;
  const masked = `https://${host}/dns-query/${"•".repeat(8)}${device.token.slice(-5)}`;
  openSheet((close) => {
    const address = el("div", { class: "tiny grow", style: "overflow-wrap:anywhere", text: masked });
    let shown = false;
    const reveal = el("button", {
      class: "btn small ghost",
      type: "button",
      text: "Show",
      onclick: () => {
        shown = !shown;
        address.textContent = shown ? url : masked;
        reveal.textContent = shown ? "Hide" : "Show";
      }
    });
    return [
      el("div", { class: "sheet-head" }, [el("h2", { text: device.name }), el("p", { class: "muted", text: lastQuery(device) })]),
      el("div", { class: "row" }, [address, reveal]),
      el("div", { class: "sheet-actions" }, [
        el("button", {
          class: "btn",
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
        }),
        installsProfiles && el("a", { class: "btn", href: `/profile.mobileconfig?token=${device.token}`, text: "Install Apple profile" }),
        el("button", {
          class: "btn",
          type: "button",
          text: "Rename",
          onclick: async () => {
            close();
            const name = await promptSheet("Rename device", device.name, "Save");
            if (!name || name === device.name) return;
            try {
              await renameDevice(device.token, name);
            } catch {
              toast("Something went wrong.");
            }
          }
        }),
        el("button", {
          class: "btn danger",
          type: "button",
          text: "Remove",
          onclick: async () => {
            close();
            const confirmed = await confirmSheet("Remove device", `"${device.name}" stops resolving through this app.`, "Remove");
            if (!confirmed) return;
            try {
              await removeDevice(device.token);
            } catch {
              toast("Something went wrong.");
            }
          }
        }),
        el("button", { class: "btn ghost", type: "button", text: "Cancel", onclick: close })
      ])
    ];
  });
}

function devicesGroup(state) {
  const list = el("div", { class: "list" });
  if (state.devices.length === 0) list.append(el("div", { class: "empty", text: "No devices yet. Each device gets its own DNS address." }));
  for (const device of state.devices) {
    list.append(
      el("button", { class: "list-item list-link", type: "button", onclick: () => deviceSheet(device, state.host) }, [
        el("span", { class: "grow" }, [el("div", { text: device.name }), el("div", { class: "tiny", text: lastQuery(device) })]),
        icon("chevron")
      ])
    );
  }
  const add = guarded(async () => {
    const name = await promptSheet("Add device", "", "Add", "Device name");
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

  container.append(el("div", { class: "list-bar" }, [el("h1", { text: "Settings" })]));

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

  const loggingTrack = el(
    "button",
    {
      class: "switch-track",
      type: "button",
      role: "switch",
      "aria-checked": settings.logEnabled ? "true" : "false",
      "aria-label": "Log DNS queries",
      onclick: async () => {
        const next = loggingTrack.getAttribute("aria-checked") !== "true";
        loggingTrack.setAttribute("aria-checked", next ? "true" : "false");
        try {
          await saveSettings({ logEnabled: next }, true);
        } catch {
          loggingTrack.setAttribute("aria-checked", currentState().settings.logEnabled ? "true" : "false");
          toast("Something went wrong.");
        }
      }
    },
    [el("span", { class: "switch-knob" })]
  );

  container.append(
    el("section", { class: "group" }, [
      el("div", { class: "card tight" }, [el("div", { class: "switch" }, [el("span", { class: "grow", text: "Log DNS queries" }), loggingTrack])]),
      el("p", { class: "tiny group-note", text: "Kept for 24 hours, then deleted automatically." })
    ])
  );
  container.append(devicesGroup(state));
}
