import { el, icon, iconButton, guarded, breakable, keepFocus } from "../dom.js";
import { snackbar, setFab, pageHead, openDialog, confirmDialog, promptDialog, textField, fieldError, loading, emptyState } from "../ui.js";
import { LOCALE, relativeTime } from "../format.js";
import { currentState, cachedRules, loadRules, setRule, saveSettings, setSource, removeSource, refreshSources } from "../store.js";

const barActions = document.getElementById("bar-actions");
const URL_INPUT = { inputMode: "url", autocapitalize: "none", spellcheck: false, autocorrect: false };
const SOURCE_ERRORS = {
  invalid_url: "Enter an HTTPS URL",
  source_unreachable: "Couldn't download this blocklist",
  invalid_blocklist: "This URL doesn't point to a blocklist"
};

const section = (title, content) => el("section", { class: "group" }, [el("h2", { text: title }), content]);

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
        const message = SOURCE_ERRORS[error.code];
        if (!message) {
          add.disabled = false;
          return snackbar("Something went wrong");
        }
        if (error.code === "source_unreachable") add.disabled = false;
        fieldError(url, message);
      }
    });
    return el("form", { onsubmit: (event) => { event.preventDefault(); if (!add.disabled) submit(); } }, [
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
  for (const source of sources) {
    const built = compiled.get(source.url);
    const remove = guarded(async () => {
      const message = state.settings.deployHookSet ? "Its domains stop being blocked once the update finishes" : "Its domains stop being blocked after the next update";
      if (!(await confirmDialog("Remove blocklist", message, "Remove"))) return;
      try {
        await removeSource(source.url);
      } catch {
        snackbar("Something went wrong");
      }
    });
    list.append(
      el("div", { class: "list-item manage" }, [
        el("span", { class: "grow" }, [
          el("div", { text: source.name || source.url }),
          el("div", { class: "supporting" }, el("a", { class: "link", href: source.url, target: "_blank", rel: "noopener noreferrer" }, breakable(source.url))),
          el("div", {
            class: "supporting",
            text: built ? `${built.domains.toLocaleString(LOCALE)} domains · Updated ${relativeTime(Date.parse(state.list.builtAt))}` : state.settings.deployHookSet ? "Updating now" : "Applies on the next update"
          })
        ]),
        iconButton("trash", `Remove ${source.name || source.url}`, remove)
      ])
    );
  }
  list.append(el("button", { class: "list-item action", type: "button", onclick: addBlocklist }, [icon("add"), el("span", { class: "grow", text: "Add blocklist" })]));
  return section("Blocklists", list);
}

function addRule(onAdded) {
  openDialog((close) => {
    const add = el("button", { class: "btn text", type: "submit", text: "Add", disabled: true });
    const domain = textField("Domain", { ...URL_INPUT, enterKeyHint: "done", oninput: (event) => (add.disabled = !event.target.value.trim()) });
    let action = "block";
    const choice = (value, label) =>
      el("label", { class: "choice" }, [el("input", { type: "radio", class: "radio", name: "rule", checked: value === action, onchange: () => (action = value) }), el("span", { text: label })]);
    const submit = guarded(async () => {
      const host = domain.querySelector("input").value.trim().toLowerCase();
      if (!host) return;
      add.disabled = true;
      try {
        await setRule(host, action);
        close();
        onAdded();
      } catch (error) {
        if (error.code !== "invalid_host") {
          add.disabled = false;
          return snackbar("Something went wrong");
        }
        fieldError(domain, "Enter a valid domain");
      }
    });
    return el("form", { onsubmit: (event) => { event.preventDefault(); if (!add.disabled) submit(); } }, [
      el("h2", { text: "Add rule" }),
      domain,
      el("div", { class: "choices" }, [choice("block", "Block"), choice("allow", "Allow")]),
      el("div", { class: "dialog-actions" }, [el("button", { class: "btn text", type: "button", text: "Cancel", onclick: close }), add])
    ]);
  });
}

let activeRules = null;

function rulesGroup() {
  const list = el("div", { class: "list" });
  let generation = 0;

  const remove = (rule) =>
    guarded(async () => {
      try {
        await setRule(rule.host, "remove");
        paint();
        snackbar(`Removed rule for ${rule.host}`, "Undo", async () => {
          try {
            await setRule(rule.host, rule.action);
            if (activeRules?.list.isConnected) activeRules.paint();
          } catch {
            snackbar("Something went wrong");
          }
        });
      } catch {
        snackbar("Something went wrong");
      }
    });

  const show = (rules) => {
    const rows =
      rules.length > 0
        ? rules.map((rule) =>
            el("div", { class: "list-item manage", "data-key": rule.host }, [
              el("span", { class: "grow" }, [el("div", {}, breakable(rule.host)), el("div", { class: "supporting", text: rule.action === "allow" ? "Allow" : "Block" })]),
              iconButton("close", `Remove ${rule.host}`, remove(rule))
            ])
          )
        : [el("div", { class: "list-item" }, el("span", { class: "grow supporting", text: "No custom rules yet" }))];
    keepFocus(list, () => list.replaceChildren(...rows));
  };

  const paint = async () => {
    const run = ++generation;
    try {
      const { rules } = await loadRules();
      if (run !== generation || !list.isConnected) return;
      show(rules);
    } catch {
      if (run !== generation || !list.isConnected) return;
      list.replaceChildren(emptyState("warning", "Couldn't load rules", "Check your connection and try again", el("button", { class: "btn", type: "button", text: "Try again", onclick: paint })));
    }
  };

  activeRules = { list, paint };
  if (cachedRules()) show(cachedRules());
  else list.append(loading());
  paint();
  return { node: section("Custom rules", list), paint };
}

function resolverGroup(settings) {
  const value = el("div", { class: "supporting" }, breakable(settings.resolver));
  const edit = guarded(async () => {
    const next = await promptDialog("Upstream DNS", currentState().settings.resolver, { label: "DoH URL", action: "Save", input: { ...URL_INPUT, onfocus: (event) => { event.target.setSelectionRange(0, 0); event.target.scrollLeft = 0; } } });
    if (!next) return;
    try {
      const saved = await saveSettings({ resolver: next });
      value.replaceChildren(...breakable(saved.resolver));
      snackbar("Saved");
    } catch (error) {
      const message = {
        invalid_resolver: "DoH URL must start with https://",
        resolver_unreachable: "DNS server didn't respond, so it wasn't saved"
      }[error.code];
      snackbar(message || "Something went wrong");
    }
  });
  return section("Upstream DNS", el("div", { class: "list" }, el("button", { class: "list-item action", type: "button", onclick: edit }, el("span", { class: "grow" }, [el("div", { text: "DoH URL" }), value]))));
}

export function renderProtection(container) {
  const state = currentState();
  if (!state) return;
  container.dataset.title = "Protection";
  if (state.settings.deployHookSet && (state.list.sources || []).length > 0) {
    barActions.append(
      iconButton(
        "refresh",
        "Check for updates",
        guarded(async () => {
          try {
            const { updating, failed } = await refreshSources();
            snackbar(failed ? "Something went wrong" : updating ? "Updating blocklists" : "Blocklists are up to date");
          } catch {
            snackbar("Something went wrong");
          }
        })
      )
    );
  }
  const rules = rulesGroup();
  setFab({ icon: "add", label: "Add rule", onClick: () => addRule(rules.paint) });
  container.append(
    pageHead("Protection"),
    el("div", { class: "panes" }, [
      el("div", { class: "pane-fixed" }, [blocklistsGroup(state), resolverGroup(state.settings)]),
      el("div", { class: "pane-main" }, rules.node)
    ])
  );
}
