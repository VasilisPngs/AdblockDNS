import { el, clear, toast, confirmSheet, guarded } from "../dom.js";
import { t, relativeTime, locale } from "../i18n.js";
import { currentState, loadRules, setRule, setSource, removeSource } from "../api.js";

function sourceCard(state) {
  const compiled = new Map((state.list.compiled || []).map((entry) => [entry.url, entry]));
  const card = el("div", { class: "card" }, [
    el("div", { class: "row between wrap" }, [
      el("h2", { text: t("sourcesTitle") }),
      el("span", { class: "tiny", text: t("listBuilt", { when: relativeTime(Date.parse(state.list.builtAt)) }) })
    ])
  ]);

  const list = el("div", { class: "list" });
  if ((state.list.sources || []).length === 0) {
    list.append(el("div", { class: "empty", text: t("noSources") }));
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
              ? [t("sourceDomains", { count: built.domains.toLocaleString(locale()) }), built.version && !built.version.includes('"') && t("sourceVersion", { version: built.version })].filter(Boolean).join(" · ")
              : t(state.settings.deployHookSet ? "sourceBuilding" : "sourcePending")
          })
        ]),
        el("button", {
          class: "btn small ghost danger",
          type: "button",
          text: t("remove"),
          onclick: async () => {
            const confirmed = await confirmSheet(t("removeSource"), t("removeSourceBody"), t("remove"));
            if (!confirmed) return;
            try {
              await removeSource(source.url);
              toast(t("saved"));
            } catch {
              toast(t("requestFailed"));
            }
          }
        })
      ])
    );
  }
  card.append(list);

  let url = "";
  let name = "";
  const urlInput = el("input", {
    type: "text",
    inputMode: "url",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: t("sourceUrl"),
    oninput: (event) => {
      url = event.target.value;
    }
  });
  const nameInput = el("input", {
    type: "text",
    autocomplete: "off",
    placeholder: t("sourceName"),
    oninput: (event) => {
      name = event.target.value;
    }
  });
  const submit = guarded(async () => {
    if (!url.trim()) return;
    urlInput.blur();
    nameInput.blur();
    try {
      await setSource(url.trim(), name.trim());
      toast(t("saved"));
    } catch (error) {
      toast(error.code === "invalid_url" ? t("invalidUrl") : t("requestFailed"));
    }
  });

  card.append(
    el("form", { onsubmit: (event) => { event.preventDefault(); submit(); } }, [
      urlInput,
      el("div", { class: "input-row" }, [nameInput, el("button", { class: "btn primary", type: "submit", text: t("addSource") })])
    ])
  );
  return card;
}

function ruleCard() {
  const card = el("div", { class: "card" }, [el("h2", { text: t("myRules") })]);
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
        list.append(el("div", { class: "empty", text: t("noRules") }));
        return;
      }
      for (const rule of rules) {
        list.append(
          el("div", { class: "list-item" }, [
            el("span", { class: "grow" }, [
              el("div", { class: rule.action === "block" ? "danger-text" : null, text: rule.host }),
              el("div", { class: "tiny", text: rule.action === "allow" ? t("actionAllow") : t("actionBlock") })
            ]),
            el("button", {
              class: "btn small ghost",
              type: "button",
              text: t("remove"),
              onclick: async () => {
                try {
                  await setRule(rule.host, "remove");
                  toast(t("ruleRemoved"));
                  paint();
                } catch {
                  toast(t("requestFailed"));
                }
              }
            })
          ])
        );
      }
    } catch {
      if (run !== generation) return;
      clear(list);
      list.append(el("div", { class: "empty", text: t("requestFailed") }));
    }
  };

  const submit = guarded(async (action) => {
    const host = pending.trim().toLowerCase();
    if (!host) return;
    try {
      await setRule(host, action);
      pending = "";
      input.value = "";
      toast(t("ruleAdded"));
      paint();
    } catch (error) {
      toast(error.code === "invalid_host" ? t("invalidHost") : t("requestFailed"));
    }
  });

  const input = el("input", {
    type: "text",
    inputMode: "url",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: t("hostPlaceholder"),
    oninput: (event) => {
      pending = event.target.value;
    }
  });

  card.append(list);
  card.append(
    el("form", { class: "input-row", onsubmit: (event) => { event.preventDefault(); submit("block"); } }, [
      input,
      el("button", { class: "btn", type: "button", text: t("actionAllow"), onclick: () => submit("allow") }),
      el("button", { class: "btn primary", type: "submit", text: t("actionBlock") })
    ])
  );
  paint();
  return card;
}

export function renderProtection(container) {
  const state = currentState();
  if (!state) return;

  container.append(el("div", { class: "list-bar" }, [el("h1", { text: t("protectionTitle") })]));
  container.append(sourceCard(state));
  container.append(ruleCard());
}
