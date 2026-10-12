import { el, clear, toast, openSheet, confirmAction, sheetBar, checkButton, guarded, breakable, spinner, emptyState, swipeAction } from "../dom.js";
import { LOCALE, relativeTime } from "../format.js";
import { currentState, cachedRules, loadRules, setRule, saveSettings, setSource, removeSource } from "../api.js";

function addBlocklistSheet() {
  openSheet((close) => {
    const add = checkButton({ disabled: true });
    const urlInput = el("input", {
      type: "text",
      inputMode: "url",
      autocapitalize: "none",
      autocomplete: "off",
      spellcheck: false,
      autocorrect: false,
      placeholder: "URL",
      oninput: (event) => {
        add.disabled = !event.target.value.trim();
      }
    });
    const nameInput = el("input", { type: "text", autocomplete: "off", placeholder: "Name (optional)", enterKeyHint: "done" });
    const submit = guarded(async () => {
      const url = urlInput.value.trim();
      if (!url) return;
      try {
        await setSource(url, nameInput.value.trim());
        close();
      } catch (error) {
        toast(error.code === "invalid_url" ? "That is not an https URL." : "Something went wrong.");
      }
    });
    return el("form", { onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      sheetBar("Add blocklist", close, add),
      urlInput,
      nameInput
    ]);
  });
}

function blocklistsGroup(state) {
  const compiled = new Map((state.list.compiled || []).map((entry) => [entry.url, entry]));
  const list = el("div", { class: "list" });
  if ((state.list.sources || []).length === 0) {
    list.append(emptyState("shield", "No blocklists", "Only your custom rules apply."));
  }
  for (const source of state.list.sources || []) {
    const built = compiled.get(source.url);
    const confirmRemoval = (anchor) => confirmAction(anchor, "Remove blocklist", "Its domains stop being blocked after the next update.", "Remove");
    const removal = async () => {
      try {
        await removeSource(source.url);
        return true;
      } catch {
        toast("Something went wrong.");
        return false;
      }
    };
    list.append(
      swipeAction(el("div", { class: "list-item" }, [
        el("span", { class: "grow" }, [
          el("div", { text: source.name || source.url }),
          el("div", { class: "tiny" }, [
            el("a", { class: "link", href: source.url, target: "_blank", rel: "noopener noreferrer" }, breakable(source.url))
          ]),
          el("div", {
            class: "tiny",
            text: built
              ? `${built.domains.toLocaleString(LOCALE)} domains`
              : state.settings.deployHookSet ? "Updating now" : "Applies on the next update"
          })
        ]),
        el("button", {
          class: "btn small ghost danger fine-only",
          type: "button",
          text: "Remove",
          onclick: async (event) => {
            if (await confirmRemoval(event.currentTarget)) removal();
          }
        })
      ]), "Remove", removal, confirmRemoval)
    );
  }
  return [
    el("section", { class: "group" }, [
      el("h2", { text: "Blocklists" }),
      el("div", { class: "card flush" }, list),
      el("p", { class: "tiny group-note", text: `Updated ${relativeTime(Date.parse(state.list.builtAt))}.` })
    ]),
    el("section", { class: "group" }, el("div", { class: "card flush" }, el("button", { class: "list-action", type: "button", text: "Add blocklist", onclick: addBlocklistSheet })))
  ];
}

function rulesGroup() {
  const list = el("div", { class: "list" });
  let pending = "";
  let generation = 0;

  const show = (rules) => {
    clear(list);
    if (rules.length === 0) {
      list.append(emptyState("list", "No rules yet", "Block or allow a domain below."));
      return;
    }
    for (const rule of rules) {
      const removal = async () => {
        try {
          await setRule(rule.host, "remove");
          paint();
          return true;
        } catch {
          toast("Something went wrong.");
          return false;
        }
      };
      list.append(
        swipeAction(el("div", { class: "list-item" }, [
          el("span", { class: "grow" }, [
            el("div", {}, breakable(rule.host)),
            el("div", { class: "tiny", text: rule.action === "allow" ? "Allow" : "Block" })
          ]),
          el("button", { class: "btn small ghost danger fine-only", type: "button", text: "Remove", onclick: removal })
        ]), "Remove", removal)
      );
    }
  };

  const paint = async () => {
    const run = ++generation;
    try {
      const { rules } = await loadRules();
      if (run !== generation) return;
      show(rules);
    } catch {
      if (run !== generation) return;
      clear(list);
      list.append(emptyState("warning", "Couldn't load rules", "Check your connection and try again.", el("button", { class: "btn", type: "button", text: "Try again", onclick: paint })));
    }
  };

  const submit = guarded(async (action) => {
    const host = pending.trim().toLowerCase();
    if (!host) return;
    try {
      await setRule(host, action);
      pending = "";
      input.value = "";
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
    spellcheck: false,
    autocorrect: false,
    placeholder: "example.com",
    oninput: (event) => {
      pending = event.target.value;
    }
  });

  if (cachedRules()) show(cachedRules());
  else list.append(spinner());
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
    spellcheck: false,
    autocorrect: false,
    placeholder: "https://example.com/dns-query",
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

export function renderProtection(container) {
  const state = currentState();
  if (!state) return;

  container.append(el("h1", { text: "Protection" }));
  container.append(...blocklistsGroup(state));
  container.append(rulesGroup());
  container.append(resolverGroup(state.settings));
}
