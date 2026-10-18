import { el, icon, iconButton, snackbar, openDialog, confirmDialog, textField, guarded, breakable, loading, emptyState } from "../dom.js";
import { LOCALE, relativeTime } from "../format.js";
import { currentState, cachedRules, loadRules, setRule, saveSettings, setSource, removeSource } from "../api.js";

const URL_INPUT = { inputMode: "url", autocapitalize: "none", spellcheck: false, autocorrect: false };

const section = (title, content, note) => el("section", { class: "group" }, [title ? el("h2", { text: title }) : null, content, note]);

function addBlocklist() {
  openDialog((close) => {
    const add = el("button", { class: "btn text", type: "submit", text: "Add", disabled: true });
    const url = textField("URL", { ...URL_INPUT, oninput: (event) => (add.disabled = !event.target.value.trim()) });
    const name = textField("Name (optional)", { enterKeyHint: "done" });
    const submit = guarded(async () => {
      const value = url.querySelector("input").value.trim();
      if (!value) return;
      add.disabled = true;
      try {
        await setSource(value, name.querySelector("input").value.trim());
        close();
      } catch (error) {
        add.disabled = false;
        snackbar(error.code === "invalid_url" ? "That is not an https URL." : "Something went wrong.");
      }
    });
    return el("form", { onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      el("h2", { text: "Add blocklist" }),
      url,
      name,
      el("div", { class: "dialog-actions" }, [el("button", { class: "btn text", type: "button", text: "Cancel", onclick: close }), add])
    ]);
  });
}

function blocklistsGroup(state) {
  const compiled = new Map((state.list.compiled || []).map((entry) => [entry.url, entry]));
  const sources = state.list.sources || [];
  const list = el("div", { class: "list" });
  if (sources.length === 0) list.append(emptyState("shield", "No blocklists", "Only your custom rules apply."));
  for (const source of sources) {
    const built = compiled.get(source.url);
    const remove = guarded(async () => {
      if (!(await confirmDialog("Remove blocklist", "Its domains stop being blocked after the next update.", "Remove", "Cancel"))) return;
      try {
        await removeSource(source.url);
      } catch {
        snackbar("Something went wrong.");
      }
    });
    list.append(
      el("div", { class: "list-item manage" }, [
        el("span", { class: "grow" }, [
          el("div", { text: source.name || source.url }),
          el("div", { class: "supporting" }, el("a", { class: "link", href: source.url, target: "_blank", rel: "noopener noreferrer" }, breakable(source.url))),
          el("div", {
            class: "supporting",
            text: built ? `${built.domains.toLocaleString(LOCALE)} domains` : state.settings.deployHookSet ? "Updating now" : "Applies on the next update"
          })
        ]),
        iconButton("trash", remove)
      ])
    );
  }
  list.append(el("button", { class: "list-item action add", type: "button", onclick: addBlocklist }, [icon("add"), el("span", { class: "grow", text: "Add blocklist" })]));
  return section("Blocklists", list, el("p", { class: "note", text: `Updated ${relativeTime(Date.parse(state.list.builtAt))}.` }));
}

function rulesGroup() {
  const list = el("div", { class: "list" });
  let generation = 0;

  const remove = (host) =>
    guarded(async () => {
      try {
        await setRule(host, "remove");
        paint();
      } catch {
        snackbar("Something went wrong.");
      }
    });

  const show = (rules) => {
    if (rules.length === 0) return list.replaceChildren(emptyState("list", "No rules yet", "Block or allow a domain below."));
    list.replaceChildren(
      ...rules.map((rule) =>
        el("div", { class: "list-item manage" }, [
          el("span", { class: "grow" }, [el("div", {}, breakable(rule.host)), el("div", { class: "supporting", text: rule.action === "allow" ? "Allow" : "Block" })]),
          iconButton("close", remove(rule.host))
        ])
      )
    );
  };

  const paint = async () => {
    const run = ++generation;
    try {
      const { rules } = await loadRules();
      if (run !== generation) return;
      show(rules);
    } catch {
      if (run !== generation) return;
      list.replaceChildren(emptyState("warning", "Couldn't load rules", "Check your connection and try again.", el("button", { class: "btn", type: "button", text: "Try again", onclick: paint })));
    }
  };

  const field = textField("Domain", { ...URL_INPUT, placeholder: "example.com", enterKeyHint: "done" });
  const input = field.querySelector("input");
  const submit = guarded(async (action) => {
    const host = input.value.trim().toLowerCase();
    if (!host) return;
    try {
      await setRule(host, action);
      input.value = "";
      paint();
    } catch (error) {
      snackbar(error.code === "invalid_host" ? "That is not a valid domain." : "Something went wrong.");
    }
  });

  if (cachedRules()) show(cachedRules());
  else list.append(loading());
  paint();
  return section(
    "Custom rules",
    list,
    el("form", { class: "panel", onsubmit: (event) => { event.preventDefault(); submit("block"); } }, [
      field,
      el("div", { class: "row-buttons" }, [
        el("button", { class: "btn tonal", type: "button", text: "Allow", onclick: () => submit("allow") }),
        el("button", { class: "btn", type: "submit", text: "Block" })
      ])
    ])
  );
}

function resolverGroup(settings) {
  const field = textField("DoH URL", { ...URL_INPUT, placeholder: "https://example.com/dns-query", enterKeyHint: "done", value: settings.resolver });
  const input = field.querySelector("input");
  const submit = guarded(async () => {
    input.blur();
    try {
      const saved = await saveSettings({ resolver: input.value.trim() });
      input.value = saved.resolver;
      snackbar("Saved");
    } catch (error) {
      const message = {
        invalid_resolver: "Not a DoH URL. It must start with https://",
        resolver_unreachable: "That DNS server did not answer a test query, so it was not saved."
      }[error.code];
      snackbar(message || "Something went wrong.");
    }
  });
  return section(
    "Upstream DNS",
    el("form", { class: "panel", onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      field,
      el("div", { class: "row-buttons" }, el("button", { class: "btn", type: "submit", text: "Save" }))
    ])
  );
}

export function renderProtection(container) {
  const state = currentState();
  if (!state) return;
  container.dataset.title = "Protection";
  container.append(blocklistsGroup(state), rulesGroup(), resolverGroup(state.settings));
}
