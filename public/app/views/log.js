import { el, breakable, icon, iconButton, keepFocus, guarded } from "../dom.js";
import { snackbar, loading, emptyState, filterChip, chooseDialog } from "../ui.js";
import { LOCALE, dayLabel } from "../format.js";
import { currentState, cachedRules, loadLog, loadRules, setRule } from "../store.js";

const FILTERS = [
  ["", "All"],
  ["block", "Blocked"],
  ["allow", "Allowed"]
];
const ACTION_LABELS = ["Remove", "Allow", "Block"];
const SOURCES = { list: "Blocked by blocklist", cname: "Blocked by CNAME", custom: "Blocked by custom rule", allow: "Allowed by custom rule", none: "Allowed", cache: "Cached", stale: "Cached, refreshing", off: "Protection off" };
const POLL_MIN_MS = 5000;
const POLL_MAX_MS = 60000;
const LIVE_CAP = 600;

let filter = "";
let search = "";
let device = "";
let live = null;
let memo = null;

function actionButton(label, host, variant, onclick) {
  return el(
    "button",
    { class: `btn ${variant} log-action`, type: "button", ariaLabel: `${label} ${host}`, onclick },
    ACTION_LABELS.map((text) => el("span", text === label ? { text } : { class: "ghost-label", text }))
  );
}

function rowNode(entry, ruleMap, deviceNames, onRule, clock) {
  const blocked = entry.action === "block";
  const known = ruleMap.get(entry.name);

  const apply = async (button, host, action) => {
    const refocus = button.matches(":focus-visible");
    button.disabled = true;
    try {
      await setRule(host, action);
      onRule(host, action, refocus ? String(entry.id) : null);
    } catch {
      button.disabled = false;
      snackbar("Something went wrong");
    }
  };

  const action = known
    ? actionButton("Remove", entry.name, "text", (event) => apply(event.currentTarget, entry.name, "remove"))
    : blocked
      ? actionButton("Allow", entry.name, "tonal", (event) => apply(event.currentTarget, entry.name, "allow"))
      : actionButton("Block", entry.name, "tonal", (event) => apply(event.currentTarget, entry.name, "block"));

  const day = dayLabel(entry.at);
  const time = clock.format(new Date(entry.at));
  const meta = [day ? `${day} ${time}` : time, entry.type, SOURCES[entry.source] || entry.source];
  const deviceName = deviceNames.get(entry.token);
  if (deviceName) meta.push(deviceName);
  if (entry.rule && entry.rule !== entry.name) meta.push(entry.rule);
  const stated = (known === "block" && entry.source === "custom") || (known === "allow" && entry.source === "allow");
  if (known && !stated) meta.push(`Rule: ${known === "allow" ? "Allow" : "Block"}`);

  return el("div", { class: blocked ? "list-item log-row blocked" : "list-item log-row", "data-key": String(entry.id) }, [
    icon(blocked ? "block" : "allowed"),
    el("div", { class: "log-name" }, breakable(entry.name)),
    el("div", { class: "log-meta supporting", text: meta.join(" · ") }),
    action
  ]);
}

export function stopLog() {
  if (!live) return;
  live.stop();
  live = null;
}

export function refreshLog() {
  if (live && live.node.isConnected) live.update();
}

const clock = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function renderLog(container, controls) {
  stopLog();
  if (!currentState()) return;
  const ruleMap = new Map();
  const deviceNames = new Map();
  const listNode = el("div", { class: "list log-list" });
  const sentinel = el("div", { class: "log-sentinel" });
  const chips = el("div", { class: "chips" });
  let generation = 0;
  let typing = 0;
  let timer = 0;
  let controller = null;
  let newest = null;
  let latest = 0;
  let oldest = 0;
  let more = false;
  let loadingMore = false;
  let polling = false;
  let shown = [];

  const syncDevices = () => {
    const devices = currentState()?.devices || [];
    if (device && !devices.some((item) => String(item.created_at) === device)) device = "";
    deviceNames.clear();
    for (const item of devices) deviceNames.set(item.token, item.name);
    let menu = null;
    if (devices.length > 0) {
      const options = [{ value: "", label: "All devices" }, ...devices.map((item) => ({ value: String(item.created_at), label: item.name }))];
      const active = device ? options.find((option) => option.value === device) : null;
      menu = el(
        "button",
        {
          type: "button",
          class: active ? "chip on" : "chip",
          ariaHasPopup: "dialog",
          onclick: guarded(async () => {
            const next = await chooseDialog("Device", options, device);
            if (next === null || next === device) return;
            device = next;
            syncDevices();
            paint();
          })
        },
        [el("span", { text: active ? active.label : "Device" }), icon("dropdown")]
      );
    }
    const items = [
      ...FILTERS.map(([value, label]) =>
        filterChip(label, value === filter, () => {
          if (value === filter) return;
          filter = value;
          syncDevices();
          paint();
        })
      ),
      menu
    ].filter(Boolean);
    if (chips.firstChild) keepFocus(chips, () => chips.replaceChildren(...items));
    else chips.replaceChildren(...items);
  };

  const query = (extra) => ({ action: filter, q: search, device, ...extra });
  const memoKey = () =>
    JSON.stringify([
      query(),
      currentState().settings.logEnabled,
      (currentState().devices || []).map(({ token, name, created_at }) => [token, name, created_at])
    ]);
  const remember = () => {
    memo = { key: memoKey(), log: shown, more, latest };
  };
  const rowEntries = new WeakMap();
  const makeRow = (entry) => {
    const node = rowNode(entry, ruleMap, deviceNames, applyRule, clock);
    rowEntries.set(node, entry);
    return node;
  };
  const applyRule = (host, action, focusKey) => {
    if (action === "remove") ruleMap.delete(host);
    else ruleMap.set(host, action);
    for (const node of listNode.querySelectorAll(".log-row")) {
      const item = rowEntries.get(node);
      if (!item || item.name !== host) continue;
      const next = makeRow(item);
      node.replaceWith(next);
      if (focusKey && next.dataset.key === focusKey) next.querySelector(".log-action")?.focus({ preventScroll: true });
    }
  };
  const rows = (log) => log.map(makeRow);
  const emptyNode = () =>
    filter || search || device
      ? emptyState("search", "No results", "Try another filter or search")
      : currentState().settings.logEnabled
        ? emptyState("clock", "No queries yet", "Queries from your devices appear here")
        : emptyState("pause", "Query logging is off", "Turn it on in Settings");

  const stop = () => {
    clearTimeout(typing);
    typing = 0;
    clearTimeout(timer);
    timer = 0;
    controller?.abort();
    observer.disconnect();
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = 0;
    if (!listNode.isConnected) {
      stop();
      return;
    }
    if (document.visibilityState !== "visible") return;
    const age = newest ? Date.now() - newest.at : POLL_MAX_MS;
    timer = setTimeout(poll, Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, age)));
  };

  const paint = async (refreshRules = false) => {
    if (!listNode.isConnected) return;
    syncDevices();
    const run = ++generation;
    loadingMore = false;
    polling = false;
    clearTimeout(timer);
    timer = 0;
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    if (!listNode.firstChild) listNode.append(loading());
    listNode.classList.add("busy");
    try {
      const existingRules = !refreshRules && cachedRules();
      const [page, rulesPayload] = await Promise.all([loadLog(query(), signal), existingRules ? Promise.resolve({ rules: existingRules }) : loadRules()]);
      if (run !== generation || !listNode.isConnected) return;
      ruleMap.clear();
      for (const rule of rulesPayload.rules) ruleMap.set(rule.host, rule.action);
      newest = page.log[0] || null;
      latest = Math.max(page.log[0]?.id || 0, page.latest || 0);
      oldest = page.log.length > 0 ? page.log[page.log.length - 1].id : 0;
      more = page.more;
      shown = page.log;
      remember();
      keepFocus(listNode, () => listNode.replaceChildren(...(page.log.length === 0 ? [emptyNode()] : [...rows(page.log), sentinel])));
    } catch {
      if (run !== generation || !listNode.isConnected) return;
      newest = null;
      latest = 0;
      more = false;
      listNode.replaceChildren(emptyState("warning", "Couldn't load the log", "Check your connection and try again", el("button", { class: "btn", type: "button", text: "Try again", onclick: () => paint(true) })));
    }
    listNode.classList.remove("busy");
    schedule();
    if (more) loadMore();
  };

  const prepend = (log) => {
    const first = listNode.querySelector(".log-row");
    if (!first) {
      keepFocus(listNode, () => listNode.replaceChildren(...rows(log), sentinel));
      return;
    }
    const bar = document.querySelector(".list-bar");
    const edge = bar && getComputedStyle(bar).position === "sticky"
      ? bar.getBoundingClientRect().bottom
      : document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0;
    const anchor = first.getBoundingClientRect().top < edge ? [...listNode.children].find((node) => node.getBoundingClientRect().bottom > edge) : null;
    const before = anchor ? anchor.getBoundingClientRect().top : 0;
    const fresh = rows(log);
    for (const node of fresh) node.classList.add("fresh");
    first.before(...fresh);
    if (anchor) scrollBy(0, anchor.getBoundingClientRect().top - before);
  };

  const poll = async () => {
    if (!listNode.isConnected || document.visibilityState !== "visible") return schedule();
    if (polling) return;
    clearTimeout(timer);
    timer = 0;
    const after = Math.max(newest ? newest.id : 0, latest);
    if (!after) return paint();
    polling = true;
    const run = generation;
    if (!controller || controller.signal.aborted) controller = new AbortController();
    try {
      const page = await loadLog(query({ after }), controller.signal);
      if (run !== generation || !listNode.isConnected) return;
      if (page.more) return paint();
      const floor = Math.max(newest ? newest.id : 0, latest);
      const added = page.log.filter((entry) => entry.id > floor);
      if (added.length > 0) {
        prepend(added);
        newest = added[0];
        latest = Math.max(latest, added[0].id, page.latest || 0);
        if (!oldest) oldest = added[added.length - 1].id;
        shown = added.concat(shown);
        if (shown.length > LIVE_CAP && scrollY < innerHeight) {
          shown = shown.slice(0, LIVE_CAP);
          oldest = shown[shown.length - 1].id;
          more = true;
          const items = listNode.querySelectorAll(".log-row");
          for (let index = LIVE_CAP; index < items.length; index += 1) items[index].remove();
        }
        remember();
      } else if (page.latest) {
        latest = Math.max(latest, page.latest);
        remember();
      }
    } catch {
    } finally {
      if (run === generation) {
        polling = false;
        if (listNode.isConnected) schedule();
      }
    }
  };

  const loadMore = async () => {
    if (!more || loadingMore || !oldest || !listNode.isConnected) return;
    if (sentinel.getBoundingClientRect().top > innerHeight * 2) return;
    loadingMore = true;
    const run = generation;
    try {
      const page = await loadLog(query({ before: oldest }), controller?.signal);
      if (run !== generation || !listNode.isConnected) return;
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
      if (run === generation) loadingMore = false;
    }
    loadMore();
  };

  const restore = () => {
    syncDevices();
    requestAnimationFrame(() => {
      const pressed = chips.querySelector(".chip.on");
      if (!pressed) return;
      const over = pressed.getBoundingClientRect().right - chips.getBoundingClientRect().right;
      if (over > 0) chips.scrollLeft += over + 32;
    });
    const rules = cachedRules();
    if (!memo || !rules || memo.key !== memoKey()) return paint();
    for (const rule of rules) ruleMap.set(rule.host, rule.action);
    shown = memo.log;
    more = memo.more;
    newest = shown[0] || null;
    latest = memo.latest || shown[0]?.id || 0;
    oldest = shown.length > 0 ? shown[shown.length - 1].id : 0;
    if (shown.length === 0) listNode.append(emptyNode());
    else listNode.append(...rows(shown), sentinel);
    poll();
  };

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadMore();
  }, { rootMargin: "100% 0px" });
  observer.observe(sentinel);

  const applySearch = () => {
    clearTimeout(typing);
    typing = 0;
    const next = searchBox.value.trim();
    if (next === search) return;
    search = next;
    paint();
  };

  const searchBox = el("input", {
    type: "search",
    name: "search",
    placeholder: "Search domains",
    ariaLabel: "Search domains",
    maxLength: 253,
    enterKeyHint: "search",
    autocapitalize: "none",
    autocomplete: "off",
    spellcheck: false,
    autocorrect: false,
    value: search,
    onkeydown: (event) => {
      if (event.key === "Enter") {
        applySearch();
        searchBox.blur();
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (searchBox.value) {
        clearTimeout(typing);
        typing = 0;
        searchBox.value = "";
        searchBar.classList.remove("filled");
        if (search) {
          search = "";
          paint();
        }
      } else {
        searchBox.blur();
      }
    },
    oninput: (event) => {
      searchBar.classList.toggle("filled", Boolean(event.target.value));
      clearTimeout(typing);
      typing = setTimeout(applySearch, 400);
    }
  });
  const clear = iconButton(
    "close",
    "Clear search",
    () => {
      clearTimeout(typing);
      typing = 0;
      searchBox.value = "";
      searchBar.classList.remove("filled");
      if (document.activeElement === clear) searchBox.focus();
      if (search) {
        search = "";
        paint();
      }
    },
    { onpointerdown: (event) => event.preventDefault() }
  );
  const searchBar = el("label", { class: search ? "search-bar filled" : "search-bar" }, [icon("search"), searchBox, clear]);

  controls.append(el("h2", { class: "log-heading", text: "Query log" }), el("search", { class: "list-bar log-bar" }, [searchBar, chips]));
  container.append(listNode);
  live = {
    node: listNode,
    stop,
    update: () => {
      if (!memo || memo.key !== memoKey()) return paint(true);
      poll();
    }
  };
  restore();
}
