import { el, clear, searchField, toast } from "../dom.js";
import { t, locale, sourceLabel, dayLabel } from "../i18n.js";
import { currentState, loadLog, loadRules, setRule } from "../api.js";

const FILTERS = [
  ["", "filterAll"],
  ["block", "filterBlocked"],
  ["allow", "filterAllowed"]
];
const ACTION_LABELS = ["actionClear", "actionAllow", "actionBlock"];
const POLL_MIN_MS = 5000;
const POLL_MAX_MS = 60000;

let filter = "";
let search = "";
let device = "";
let live = null;

function timeFormatter() {
  return new Intl.DateTimeFormat(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

function actionButton(label, extra, onclick) {
  return el(
    "button",
    { class: `btn small log-action${extra}`, type: "button", onclick },
    ACTION_LABELS.map((key) => el("span", key === label ? { text: t(key) } : { class: "ghost-label", "aria-hidden": "true", text: t(key) }))
  );
}

function rowNode(entry, ruleMap, deviceNames, repaint, clock) {
  const classes = ["log-row"];
  if (entry.action === "block") classes.push("blocked");
  const known = ruleMap.get(entry.name);
  const actions = el("div", { class: "log-actions" });

  const apply = async (host, action) => {
    try {
      await setRule(host, action);
      toast(action === "remove" ? t("ruleRemoved") : t("ruleAdded"));
      repaint();
    } catch {
      toast(t("requestFailed"));
    }
  };

  if (known) actions.append(actionButton("actionClear", " ghost", () => apply(entry.name, "remove")));
  else if (entry.action === "block") actions.append(actionButton("actionAllow", "", () => apply(entry.name, "allow")));
  else actions.append(actionButton("actionBlock", "", () => apply(entry.name, "block")));

  const day = dayLabel(entry.at);
  const time = clock.format(new Date(entry.at));
  const meta = [day ? `${day} ${time}` : time, entry.type, sourceLabel(entry.source)];
  const deviceName = deviceNames.get(entry.token);
  if (deviceName) meta.push(deviceName);
  if (entry.rule && entry.rule !== entry.name) meta.push(entry.rule);
  if (known) meta.push(t("ruleState", { action: known === "allow" ? t("actionAllow") : t("actionBlock") }));

  return el("div", { class: classes.join(" ") }, [
    el("div", { class: "log-name", text: entry.name }),
    el("div", { class: "log-meta", text: meta.join(" · ") }),
    actions
  ]);
}

export function refreshLog() {
  if (live && live.node.isConnected) live.paint();
}

export function renderLog(container) {
  const state = currentState();
  if (!state) return;
  const devices = state.devices || [];
  if (device && !devices.some((item) => item.token === device)) device = "";
  const ruleMap = new Map();
  const deviceNames = new Map(devices.map((item) => [item.token, item.name]));
  const listNode = el("div", { class: "card flush log-list" });
  const sentinel = el("div", { class: "log-sentinel" });
  const clock = timeFormatter();
  let generation = 0;
  let typing = 0;
  let timer = 0;
  let newest = null;
  let oldest = 0;
  let more = false;
  let loadingMore = false;

  const query = (extra) => ({ action: filter, q: search, token: device, ...extra });
  const rows = (log) => log.map((entry) => rowNode(entry, ruleMap, deviceNames, paint, clock));
  const emptyText = () => t(filter || search || device ? "noMatches" : currentState().settings.logEnabled ? "noActivity" : "loggingOff");

  const schedule = () => {
    clearTimeout(timer);
    if (!listNode.isConnected) {
      observer.disconnect();
      return;
    }
    if (document.visibilityState !== "visible") return;
    const age = newest ? Date.now() - newest.at : POLL_MAX_MS;
    timer = setTimeout(poll, Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, age)));
  };

  const paint = async () => {
    const run = ++generation;
    clearTimeout(timer);
    if (!listNode.firstChild) listNode.append(el("div", { class: "empty", text: t("statusLoading") }));
    listNode.setAttribute("aria-busy", "true");
    try {
      const [page, { rules }] = await Promise.all([loadLog(query()), loadRules()]);
      if (run !== generation) return;
      ruleMap.clear();
      for (const rule of rules) ruleMap.set(rule.host, rule.action);
      clear(listNode);
      newest = page.log[0] || null;
      oldest = page.log.length > 0 ? page.log[page.log.length - 1].id : 0;
      more = page.more;
      if (page.log.length === 0) listNode.append(el("div", { class: "empty", text: emptyText() }));
      else listNode.append(...rows(page.log), sentinel);
    } catch {
      if (run !== generation) return;
      clear(listNode);
      newest = null;
      more = false;
      listNode.append(el("div", { class: "empty", text: t("requestFailed") }));
    }
    listNode.removeAttribute("aria-busy");
    schedule();
    if (more) loadMore();
  };

  const prepend = (log) => {
    const first = listNode.querySelector(".log-row");
    const bar = document.querySelector(".list-bar");
    const edge = bar ? bar.getBoundingClientRect().bottom : 0;
    const anchor = first.getBoundingClientRect().top < edge ? [...listNode.children].find((node) => node.getBoundingClientRect().bottom > edge) : null;
    const before = anchor ? anchor.getBoundingClientRect().top : 0;
    const fresh = rows(log);
    for (const node of fresh) node.classList.add("fresh");
    first.before(...fresh);
    if (anchor) scrollBy(0, anchor.getBoundingClientRect().top - before);
  };

  const poll = async () => {
    if (!listNode.isConnected || document.visibilityState !== "visible") return schedule();
    if (!newest) return paint();
    const run = generation;
    try {
      const page = await loadLog(query({ after: newest.id }));
      if (run !== generation) return;
      if (page.more) return paint();
      if (page.log.length > 0) {
        prepend(page.log);
        newest = page.log[0];
      }
    } catch {}
    schedule();
  };

  const loadMore = async () => {
    if (!more || loadingMore || !oldest || !listNode.isConnected) return;
    if (sentinel.getBoundingClientRect().top > innerHeight * 2) return;
    loadingMore = true;
    const run = generation;
    try {
      const page = await loadLog(query({ before: oldest }));
      if (run !== generation) return;
      more = page.more;
      if (page.log.length > 0) {
        oldest = page.log[page.log.length - 1].id;
        sentinel.before(...rows(page.log));
      }
    } catch {
      return;
    } finally {
      loadingMore = false;
    }
    loadMore();
  };

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadMore();
  }, { rootMargin: "100% 0px" });
  observer.observe(sentinel);

  const chips = el("div", { class: "chips" });
  for (const [value, key] of FILTERS) {
    chips.append(
      el("button", {
        class: "chip",
        type: "button",
        "aria-pressed": value === filter ? "true" : "false",
        text: t(key),
        onclick: () => {
          filter = value;
          for (const node of chips.children) node.setAttribute("aria-pressed", "false");
          chips.children[FILTERS.findIndex((item) => item[0] === value)].setAttribute("aria-pressed", "true");
          paint();
        }
      })
    );
  }

  const filters = el("div", { class: "filter-row" }, [chips]);
  const edges = () => {
    chips.classList.toggle("more-start", chips.scrollLeft > 1);
    chips.classList.toggle("more-end", chips.scrollLeft + chips.clientWidth < chips.scrollWidth - 1);
  };
  chips.addEventListener("scroll", edges, { passive: true });
  new ResizeObserver(edges).observe(chips);
  if (devices.length > 0) {
    const picker = el(
      "select",
      {
        class: device ? "chip-select active" : "chip-select",
        "aria-label": t("deviceFilter"),
        onchange: (event) => {
          device = event.target.value;
          picker.classList.toggle("active", Boolean(device));
          paint();
        }
      },
      [
        el("option", { value: "", text: t("allDevices"), selected: device === "" }),
        ...devices.map((item) => el("option", { value: item.token, text: item.name, selected: device === item.token }))
      ]
    );
    filters.append(picker);
  }

  const searchBox = searchField({
    placeholder: t("searchDomains"),
    value: search,
    oninput: (event) => {
      search = event.target.value.trim();
      clearTimeout(typing);
      typing = setTimeout(paint, 250);
    }
  });

  container.append(el("h1", { text: t("logTitle") }));
  container.append(el("div", { class: "list-bar log-bar" }, [filters, el("div", { class: "card tight" }, [searchBox])]));
  container.append(listNode);
  live = { node: listNode, paint };
  paint();
}
