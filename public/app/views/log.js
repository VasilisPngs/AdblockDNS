import { el, toast, breakable, icon, spinner, emptyState } from "../dom.js";
import { LOCALE, dayLabel } from "../format.js";
import { currentState, cachedRules, loadLog, loadRules, setRule } from "../api.js";

const FILTERS = [
  ["", "All"],
  ["block", "Blocked"],
  ["allow", "Allowed"]
];
const ACTION_LABELS = ["Remove", "Allow", "Block"];
const SOURCES = { list: "Blocked by a blocklist", cname: "Blocked by CNAME", custom: "Blocked by a custom rule", allow: "Allowed by a custom rule", none: "Allowed", cache: "Served from cache", stale: "Served from cache, refreshing", off: "Protection off" };
const POLL_MIN_MS = 5000;
const POLL_MAX_MS = 60000;

let filter = "";
let search = "";
let device = "";
let live = null;
let memo = null;

function timeFormatter() {
  return new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

function actionButton(label, extra, onclick) {
  return el(
    "button",
    { class: `btn small log-action${extra}`, type: "button", onclick },
    ACTION_LABELS.map((text) => el("span", text === label ? { text } : { class: "ghost-label", text }))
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
      repaint();
    } catch {
      toast("Something went wrong.");
    }
  };

  if (known) actions.append(actionButton("Remove", " ghost danger", () => apply(entry.name, "remove")));
  else if (entry.action === "block") actions.append(actionButton("Allow", "", () => apply(entry.name, "allow")));
  else actions.append(actionButton("Block", "", () => apply(entry.name, "block")));

  const day = dayLabel(entry.at);
  const time = clock.format(new Date(entry.at));
  const meta = [day ? `${day} ${time}` : time, entry.type, SOURCES[entry.source] || entry.source];
  const deviceName = deviceNames.get(entry.token);
  if (deviceName) meta.push(deviceName);
  if (entry.rule && entry.rule !== entry.name) meta.push(entry.rule);
  if (known) meta.push(`Rule: ${known === "allow" ? "Allow" : "Block"}`);

  return el("div", { class: classes.join(" ") }, [
    el("div", { class: "log-name" }, breakable(entry.name)),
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
  if (device && !devices.some((item) => String(item.created_at) === device)) device = "";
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
  let shown = [];

  const query = (extra) => ({ action: filter, q: search, device, ...extra });
  const memoKey = () => JSON.stringify([query(), currentState().settings.logEnabled]);
  const remember = () => {
    memo = { key: memoKey(), log: shown, more };
  };
  const rows = (log) => log.map((entry) => rowNode(entry, ruleMap, deviceNames, paint, clock));
  const emptyNode = () =>
    filter || search || device
      ? emptyState("search", "No results", "Try another filter or search.")
      : currentState().settings.logEnabled
        ? emptyState("clock", "No queries yet", "Queries from your devices appear here.")
        : emptyState("pause", "Query logging is off", "Turn it on in Settings.");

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
    if (!listNode.firstChild) listNode.append(spinner());
    listNode.classList.add("busy");
    try {
      const [page, { rules }] = await Promise.all([loadLog(query()), loadRules()]);
      if (run !== generation) return;
      ruleMap.clear();
      for (const rule of rules) ruleMap.set(rule.host, rule.action);
      newest = page.log[0] || null;
      oldest = page.log.length > 0 ? page.log[page.log.length - 1].id : 0;
      more = page.more;
      shown = page.log;
      remember();
      if (page.log.length === 0) listNode.replaceChildren(emptyNode());
      else listNode.replaceChildren(...rows(page.log), sentinel);
    } catch {
      if (run !== generation) return;
      newest = null;
      more = false;
      listNode.replaceChildren(emptyState("warning", "Couldn't load the log", "Check your connection and try again.", el("button", { class: "btn", type: "button", text: "Try again", onclick: paint })));
    }
    listNode.classList.remove("busy");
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
        shown = page.log.concat(shown);
        remember();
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
      shown = shown.concat(page.log);
      remember();
    } catch {
      return;
    } finally {
      loadingMore = false;
    }
    loadMore();
  };

  const restore = () => {
    const rules = cachedRules();
    if (!memo || !rules || memo.key !== memoKey()) return paint();
    for (const rule of rules) ruleMap.set(rule.host, rule.action);
    shown = memo.log;
    more = memo.more;
    newest = shown[0] || null;
    oldest = shown.length > 0 ? shown[shown.length - 1].id : 0;
    if (shown.length === 0) listNode.append(emptyNode());
    else listNode.append(...rows(shown), sentinel);
    poll();
  };

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadMore();
  }, { rootMargin: "100% 0px" });
  observer.observe(sentinel);

  const chips = el("div", { class: "chips" });
  for (const [value, label] of FILTERS) {
    chips.append(
      el("button", {
        class: value === filter ? "chip on" : "chip",
        type: "button",
        text: label,
        onclick: () => {
          filter = value;
          for (const node of chips.children) node.classList.toggle("on", node.textContent === label);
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
        onchange: (event) => {
          device = event.target.value;
          event.target.blur();
          picker.classList.toggle("active", Boolean(device));
          paint();
        }
      },
      [
        el("option", { value: "", text: "All devices", selected: device === "" }),
        ...devices.map((item) => el("option", { value: String(item.created_at), text: item.name, selected: device === String(item.created_at) }))
      ]
    );
    filters.append(picker);
  }

  const searchBox = el("input", {
    type: "search",
    placeholder: "Search",
    maxLength: 253,
    enterKeyHint: "search",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: false,
    autocorrect: false,
    value: search,
    onkeydown: (event) => {
      if (event.key === "Enter") searchBox.blur();
    },
    oninput: (event) => {
      search = event.target.value.trim();
      searchRow.classList.toggle("filled", Boolean(event.target.value));
      clearTimeout(typing);
      typing = setTimeout(paint, 250);
    }
  });
  const cancel = el(
    "button",
    {
      class: "search-cancel",
      type: "button",
      onpointerdown: (event) => event.preventDefault(),
      onclick: () => {
        searchBox.blur();
        if (!searchBox.value) return;
        searchBox.value = "";
        search = "";
        searchRow.classList.remove("filled");
        clearTimeout(typing);
        paint();
      }
    },
    icon("close")
  );
  const searchRow = el("div", { class: search ? "search-row filled" : "search-row" }, [searchBox, cancel]);

  container.append(el("h2", { class: "prominent", text: "Query log" }));
  container.append(el("div", { class: "list-bar log-bar" }, [filters, searchRow]));
  container.append(listNode);
  live = { node: listNode, paint };
  restore();
}
