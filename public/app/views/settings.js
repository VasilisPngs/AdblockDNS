import { el, icon, toast, confirmSheet, promptSheet, guarded } from "../dom.js";
import { relativeTime } from "../format.js";
import { themeMode, themeModes, setTheme } from "../theme.js";
import { currentState, saveSettings, addDevice, renameDevice, removeDevice } from "../api.js";

const installsProfiles = /iPhone|iPad|Macintosh/.test(navigator.userAgent);

function field(label, control) {
  return el("label", { class: "field" }, [el("span", { class: "tiny", text: label }), control]);
}

function deviceCard(state) {
  const card = el("div", { class: "card" }, [el("h2", { text: "Devices" })]);
  const list = el("div", { class: "list" });
  if (state.devices.length === 0) list.append(el("div", { class: "empty", text: "No devices yet. Each device gets its own DNS address." }));
  for (const device of state.devices) {
    const url = `https://${state.host}/dns-query/${device.token}`;
    const masked = `https://${state.host}/dns-query/${"\u2022".repeat(8)}${device.token.slice(-5)}`;
    const address = el("div", {
      class: "tiny",
      style: "overflow-wrap:anywhere",
      text: masked
    });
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
    list.append(
      el("div", { class: "list-item" }, [
        el("span", { class: "grow" }, [
          el(
            "button",
            {
              class: "device-name",
              type: "button",
              "aria-label": `${"Rename device"}: ${device.name}`,
              onclick: async () => {
                const name = await promptSheet("Rename device", device.name, "Save");
                if (!name || name === device.name) return;
                try {
                  await renameDevice(device.token, name);
                } catch {
                  toast("Something went wrong.");
                }
              }
            },
            [el("span", { text: device.name }), icon("edit")]
          ),
          el("div", {
            class: "tiny",
            text: device.last_seen_at ? `Last query ${relativeTime(device.last_seen_at)}` : "Never used"
          }),
          address
        ]),
        el("span", { class: "device-actions" }, [
          reveal,
          el("button", {
            class: "btn small ghost",
            type: "button",
            text: "Copy",
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(url);
                toast("Copied");
              } catch {
                toast(url);
              }
            }
          }),
          installsProfiles && el("a", { class: "btn small ghost accent", href: `/profile.mobileconfig?token=${device.token}`, text: "Apple profile" }),
          el("button", {
            class: "btn small ghost danger",
            type: "button",
            text: "Remove",
            onclick: async () => {
              const confirmed = await confirmSheet("Remove device", `"${device.name}" stops resolving through this app.`, "Remove");
              if (!confirmed) return;
              try {
                await removeDevice(device.token);
              } catch {
                toast("Something went wrong.");
              }
            }
          })
        ])
      ])
    );
  }
  card.append(list);

  let name = "";
  const input = el("input", {
    type: "text",
    autocomplete: "off",
    placeholder: "Device name",
    oninput: (event) => {
      name = event.target.value;
    }
  });
  const submit = guarded(async () => {
    if (!name.trim()) return;
    try {
      await addDevice(name.trim());
      name = "";
      input.value = "";
    } catch {
      toast("Something went wrong.");
    }
  });
  card.append(
    el("form", { class: "input-row", onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      input,
      el("button", { class: "btn primary", type: "submit", text: "Add device" })
    ])
  );
  return card;
}

export function renderSettings(container) {
  const state = currentState();
  if (!state) return;
  const { settings } = state;

  container.append(el("div", { class: "list-bar" }, [el("h1", { text: "Settings" })]));

  const appearance = el("div", { class: "card" }, [
    el("h2", { text: "Appearance" }),
    field(
      "Theme",
      el(
        "select",
        { onchange: (event) => setTheme(event.target.value) },
        themeModes().map((mode) =>
          el("option", {
            value: mode,
            text: mode[0].toUpperCase() + mode.slice(1),
            selected: mode === themeMode()
          })
        )
      )
    )
  ]);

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

  container.append(deviceCard(state));
  container.append(
    el("div", { class: "card" }, [
      el("div", { class: "switch boxed" }, [el("span", { class: "grow", text: "Log DNS queries" }), loggingTrack]),
      el("div", { class: "tiny", text: "Kept for 24 hours, then deleted automatically." })
    ])
  );
  container.append(appearance);
}
