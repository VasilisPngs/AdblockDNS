import { el, clear, toast, openSheet, confirmSheet, guarded } from "../dom.js";
import { LOCALE, relativeTime } from "../format.js";
import { currentState, loadRules, setRule, saveSettings, setSource, removeSource } from "../api.js";

function addBlocklistSheet() {
  openSheet((close) => {
    const urlInput = el("input", {
      type: "text",
      inputMode: "url",
      autocapitalize: "none",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "https://… blocklist URL"
    });
    const nameInput = el("input", { type: "text", autocomplete: "off", placeholder: "Name (optional)", enterKeyHint: "done" });
    const submit = guarded(async () => {
      const url = urlInput.value.trim();
      if (!url) {
        urlInput.focus();
        return;
      }
      try {
        await setSource(url, nameInput.value.trim());
        close();
        toast("Saved");
      } catch (error) {
        toast(error.code === "invalid_url" ? "That is not an https URL." : "Something went wrong.");
      }
    });
    return el("form", { onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      el("h2", { text: "Add blocklist" }),
      urlInput,
      nameInput,
      el("div", { class: "row" }, [
        el("button", { class: "btn grow", type: "button", text: "Cancel", onclick: close }),
        el("button", { class: "btn primary grow", type: "submit", text: "Add" })
      ])
    ]);
  });
}

function blocklistsGroup(state) {
  const compiled = new Map((state.list.compiled || []).map((entry) => [entry.url, entry]));
  const list = el("div", { class: "list" });
  if ((state.list.sources || []).length === 0) {
    list.append(el("div", { class: "empty", text: "No blocklist is set, so only your custom rules apply." }));
  }
  for (const source of state.list.sources || []) {
    const built = compiled.get(source.url);
    list.append(
      el("div", { class: "list-item" }, [
        el("span", { class: "grow" }, [
          el("div", { text: source.name || source.url }),
          el("div", { class: "tiny" }, [
            el("a", { class: "link", href: source.url, target: "_blank", rel: "noopener noreferrer", text: source.url })
          ]),
          el("div", {
            class: "tiny",
            text: built
              ? `${built.domains.toLocaleString(LOCALE)} domains`
              : state.settings.deployHookSet ? "Updating now" : "Applies on the next update"
          })
        ]),
        el("button", {
          class: "btn small ghost danger",
          type: "button",
          text: "Remove",
          onclick: async () => {
            const confirmed = await confirmSheet("Remove blocklist", "Its domains stop being blocked after the next update.", "Remove");
            if (!confirmed) return;
            try {
              await removeSource(source.url);
              toast("Saved");
            } catch {
              toast("Something went wrong.");
            }
          }
        })
      ])
    );
  }
  return el("section", { class: "group" }, [
    el("h2", { text: "Blocklists" }),
    el("div", { class: "card flush" }, [list, el("button", { class: "list-add", type: "button", text: "Add blocklist", onclick: addBlocklistSheet })]),
    el("p", { class: "tiny group-note", text: `Updated ${relativeTime(Date.parse(state.list.builtAt))}` })
  ]);
}

function rulesGroup() {
  const list = el("div", { class: "list" });
  let pending = "";
  let generation = 0;

  const paint = async () => {
    const run = ++generation;
    try {
      const { rules } = await loadRules();
      if (run !== generation) return;
      clear(list);
      if (rules.length === 0) {
        list.append(el("div", { class: "empty", text: "No rules yet." }));
        return;
      }
      for (const rule of rules) {
        list.append(
          el("div", { class: "list-item" }, [
            el("span", { class: "grow" }, [
              el("div", { class: rule.action === "block" ? "danger-text" : null, text: rule.host }),
              el("div", { class: "tiny", text: rule.action === "allow" ? "Allow" : "Block" })
            ]),
            el("button", {
              class: "btn small ghost",
              type: "button",
              text: "Remove",
              onclick: async () => {
                try {
                  await setRule(rule.host, "remove");
                  toast("Rule removed");
                  paint();
                } catch {
                  toast("Something went wrong.");
                }
              }
            })
          ])
        );
      }
    } catch {
      if (run !== generation) return;
      clear(list);
      list.append(el("div", { class: "empty", text: "Something went wrong." }));
    }
  };

  const submit = guarded(async (action) => {
    const host = pending.trim().toLowerCase();
    if (!host) return;
    try {
      await setRule(host, action);
      pending = "";
      input.value = "";
      toast("Rule saved");
      paint();
    } catch (error) {
      toast(error.code === "invalid_host" ? "That is not a valid domain." : "Something went wrong.");
    }
  });

  const input = el("input", {
    type: "text",
    inputMode: "url",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "domain.com",
    oninput: (event) => {
      pending = event.target.value;
    }
  });

  paint();
  return el("section", { class: "group" }, [
    el("h2", { text: "Custom rules" }),
    el("div", { class: "card flush" }, [
      list,
      el("form", { class: "list-foot input-row", onsubmit: (event) => { event.preventDefault(); submit("block"); } }, [
        input,
        el("button", { class: "btn", type: "button", text: "Allow", onclick: () => submit("allow") }),
        el("button", { class: "btn primary", type: "submit", text: "Block" })
      ])
    ])
  ]);
}

function resolverGroup(settings) {
  let value = settings.resolver;
  const input = el("input", {
    type: "text",
    inputMode: "url",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "https://…/dns-query",
    enterKeyHint: "done",
    value,
    oninput: (event) => {
      value = event.target.value;
    }
  });
  const submit = guarded(async () => {
    input.blur();
    try {
      const saved = await saveSettings({ resolver: value.trim() });
      value = saved.resolver;
      input.value = value;
      toast("Saved");
    } catch (error) {
      const message = {
        invalid_resolver: "Not a DoH URL. It must start with https://",
        resolver_unreachable: "That DNS server did not answer a test query, so it was not saved."
      }[error.code];
      toast(message || "Something went wrong.");
    }
  });
  return el("section", { class: "group" }, [
    el("h2", { text: "Upstream DNS" }),
    el("div", { class: "card flush" }, [
      el("form", { class: "list-foot input-row inline", onsubmit: (event) => { event.preventDefault(); submit(); } }, [
        input,
        el("button", { class: "btn primary", type: "submit", text: "Save" })
      ])
    ])
  ]);
}

function ruleCard() {
  const card = el("div", { class: "card" }, [el("h2", { text: "Custom rules" })]);
  const list = el("div", { class: "list" });
  let pending = "";
  let generation = 0;

  const paint = async () => {
    const run = ++generation;
    try {
      const { rules } = await loadRules();
      if (run !== generation) return;
      clear(list);
      if (rules.length === 0) {
        list.append(el("div", { class: "empty", text: "No rules yet." }));
        return;
      }
      for (const rule of rules) {
        list.append(
          el("div", { class: "list-item" }, [
            el("span", { class: "grow" }, [
              el("div", { class: rule.action === "block" ? "danger-text" : null, text: rule.host }),
              el("div", { class: "tiny", text: rule.action === "allow" ? "Allow" : "Block" })
            ]),
            el("button", {
              class: "btn small ghost",
              type: "button",
              text: "Remove",
              onclick: async () => {
                try {
                  await setRule(rule.host, "remove");
                  toast("Rule removed");
                  paint();
                } catch {
                  toast("Something went wrong.");
                }
              }
            })
          ])
        );
      }
    } catch {
      if (run !== generation) return;
      clear(list);
      list.append(el("div", { class: "empty", text: "Something went wrong." }));
    }
  };

  const submit = guarded(async (action) => {
    const host = pending.trim().toLowerCase();
    if (!host) return;
    try {
      await setRule(host, action);
      pending = "";
      input.value = "";
      toast("Rule saved");
      paint();
    } catch (error) {
      toast(error.code === "invalid_host" ? "That is not a valid domain." : "Something went wrong.");
    }
  });

  const input = el("input", {
    type: "text",
    inputMode: "url",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "domain.com",
    oninput: (event) => {
      pending = event.target.value;
    }
  });

  card.append(list);
  card.append(
    el("form", { class: "input-row", onsubmit: (event) => { event.preventDefault(); submit("block"); } }, [
      input,
      el("button", { class: "btn", type: "button", text: "Allow", onclick: () => submit("allow") }),
      el("button", { class: "btn primary", type: "submit", text: "Block" })
    ])
  );
  paint();
  return card;
}

export function renderProtection(container) {
  const state = currentState();
  if (!state) return;

  container.append(el("div", { class: "list-bar" }, [el("h1", { text: "Protection" })]));
  container.append(blocklistsGroup(state));
  container.append(rulesGroup());
  container.append(resolverGroup(state.settings));
}
