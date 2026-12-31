import { INDETERMINATE } from "./shapes.js";

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (value === false && typeof node[key] !== "boolean") continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false || child === "") continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function breakable(text) {
  return text.split(/(?<=[./])/).flatMap((part, index) => (index ? [el("wbr", { ariaHidden: "true" }), part] : [part]));
}

export function guarded(action) {
  let running = false;
  return async (...args) => {
    if (running) return;
    running = true;
    try {
      await action(...args);
    } finally {
      running = false;
    }
  };
}

function svg(tag, props = {}, children = []) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  for (const child of [].concat(children)) node.append(child);
  return node;
}

const ICONS = {
  error: "M508.5-291.5Q520-303 520-320t-11.5-28.5Q497-360 480-360t-28.5 11.5Q440-337 440-320t11.5 28.5Q463-280 480-280t28.5-11.5Zm0-160Q520-463 520-480v-160q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640v160q0 17 11.5 28.5T480-440q17 0 28.5-11.5ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z",
  check: "m382-354 339-339q12-12 28-12t28 12q12 12 12 28.5T777-636L410-268q-12 12-28 12t-28-12L182-440q-12-12-11.5-28.5T183-497q12-12 28.5-12t28.5 12l142 143Z",
  close: "M480-424 284-228q-11 11-28 11t-28-11q-11-11-11-28t11-28l196-196-196-196q-11-11-11-28t11-28q11-11 28-11t28 11l196 196 196-196q11-11 28-11t28 11q11 11 11 28t-11 28L536-480l196 196q11 11 11 28t-11 28q-11 11-28 11t-28-11L480-424Z",
  add: "M440-440H240q-17 0-28.5-11.5T200-480q0-17 11.5-28.5T240-520h200v-200q0-17 11.5-28.5T480-760q17 0 28.5 11.5T520-720v200h200q17 0 28.5 11.5T760-480q0 17-11.5 28.5T720-440H520v200q0 17-11.5 28.5T480-200q-17 0-28.5-11.5T440-240v-200Z",
  back: "m313-440 196 196q12 12 11.5 28T508-188q-12 11-28 11.5T452-188L188-452q-6-6-8.5-13t-2.5-15q0-8 2.5-15t8.5-13l264-264q11-11 27.5-11t28.5 11q12 12 12 28.5T508-715L313-520h447q17 0 28.5 11.5T800-480q0 17-11.5 28.5T760-440H313Z",
  trash: "M280-120q-33 0-56.5-23.5T200-200v-520q-17 0-28.5-11.5T160-760q0-17 11.5-28.5T200-800h160q0-17 11.5-28.5T400-840h160q17 0 28.5 11.5T600-800h160q17 0 28.5 11.5T800-760q0 17-11.5 28.5T760-720v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM428.5-291.5Q440-303 440-320v-280q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v280q0 17 11.5 28.5T400-280q17 0 28.5-11.5Zm160 0Q600-303 600-320v-280q0-17-11.5-28.5T560-640q-17 0-28.5 11.5T520-600v280q0 17 11.5 28.5T560-280q17 0 28.5-11.5ZM280-720v520-520Z",
  search: "M380-320q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l224 224q11 11 11 28t-11 28q-11 11-28 11t-28-11L532-372q-30 24-69 38t-83 14Zm0-80q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z",
  block: "M324-111.5Q251-143 197-197t-85.5-127Q80-397 80-480t31.5-156Q143-709 197-763t127-85.5Q397-880 480-880t156 31.5Q709-817 763-763t85.5 127Q880-563 880-480t-31.5 156Q817-251 763-197t-127 85.5Q563-80 480-80t-156-31.5ZM480-160q54 0 104-17.5t92-50.5L228-676q-33 42-50.5 92T160-480q0 134 93 227t227 93Zm252-124q33-42 50.5-92T800-480q0-134-93-227t-227-93q-54 0-104 17.5T284-732l448 448ZM480-480Z",
  allowed: "m424-408-86-86q-11-11-28-11t-28 11q-11 11-11 28t11 28l114 114q12 12 28 12t28-12l226-226q11-11 11-28t-11-28q-11-11-28-11t-28 11L424-408Zm56 328q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z",
  dropdown: "M459-381 314-526q-3-3-4.5-6.5T308-540q0-8 5.5-14t14.5-6h304q9 0 14.5 6t5.5 14q0 2-6 14L501-381q-5 5-10 7t-11 2q-6 0-11-2t-10-7Z",
  copy: "M360-240q-33 0-56.5-23.5T280-320v-480q0-33 23.5-56.5T360-880h360q33 0 56.5 23.5T800-800v480q0 33-23.5 56.5T720-240H360Zm0-80h360v-480H360v480ZM200-80q-33 0-56.5-23.5T120-160v-520q0-17 11.5-28.5T160-720q17 0 28.5 11.5T200-680v520h400q17 0 28.5 11.5T640-120q0 17-11.5 28.5T600-80H200Zm160-240v-480 480Z",
  show: "M607.5-372.5Q660-425 660-500t-52.5-127.5Q555-680 480-680t-127.5 52.5Q300-575 300-500t52.5 127.5Q405-320 480-320t127.5-52.5Zm-204-51Q372-455 372-500t31.5-76.5Q435-608 480-608t76.5 31.5Q588-545 588-500t-31.5 76.5Q525-392 480-392t-76.5-31.5ZM235.5-272Q125-344 61-462q-5-9-7.5-18.5T51-500q0-10 2.5-19.5T61-538q64-118 174.5-190T480-800q134 0 244.5 72T899-538q5 9 7.5 18.5T909-500q0 10-2.5 19.5T899-462q-64 118-174.5 190T480-200q-134 0-244.5-72ZM480-500Zm207.5 160.5Q782-399 832-500q-50-101-144.5-160.5T480-720q-113 0-207.5 59.5T128-500q50 101 144.5 160.5T480-280q113 0 207.5-59.5Z",
  hide: "M607-627q29 29 42.5 66t9.5 76q0 15-11 25.5T622-449q-15 0-25.5-10.5T586-485q5-26-3-50t-25-41q-17-17-41-26t-51-4q-15 0-25.5-11T430-643q0-15 10.5-25.5T466-679q38-4 75 9.5t66 42.5Zm-127-93q-19 0-37 1.5t-36 5.5q-17 3-30.5-5T358-742q-5-16 3.5-31t24.5-18q23-5 46.5-7t47.5-2q137 0 250.5 72T904-534q4 8 6 16.5t2 17.5q0 9-1.5 17.5T905-466q-18 40-44.5 75T802-327q-12 11-28 9t-26-16q-10-14-8.5-30.5T753-392q24-23 44-50t35-58q-50-101-144.5-160.5T480-720Zm0 520q-134 0-245-72.5T60-463q-5-8-7.5-17.5T50-500q0-10 2-19t7-18q20-40 46.5-76.5T166-680l-83-84q-11-12-10.5-28.5T84-820q11-11 28-11t28 11l680 680q11 11 11.5 27.5T820-84q-11 11-28 11t-28-11L624-222q-35 11-71 16.5t-73 5.5ZM222-624q-29 26-53 57t-41 67q50 101 144.5 160.5T480-280q20 0 39-2.5t39-5.5l-36-38q-11 3-21 4.5t-21 1.5q-75 0-127.5-52.5T300-500q0-11 1.5-21t4.5-21l-84-82Zm319 93Zm-151 75Z",
  clock: "M520-496v-144q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640v159q0 8 3 15.5t9 13.5l132 132q11 11 28 11t28-11q11-11 11-28t-11-28L520-496ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-400Zm0 320q133 0 226.5-93.5T800-480q0-133-93.5-226.5T480-800q-133 0-226.5 93.5T160-480q0 133 93.5 226.5T480-160Z",
  pause: "M428.5-331.5Q440-343 440-360v-240q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v240q0 17 11.5 28.5T400-320q17 0 28.5-11.5Zm160 0Q600-343 600-360v-240q0-17-11.5-28.5T560-640q-17 0-28.5 11.5T520-600v240q0 17 11.5 28.5T560-320q17 0 28.5-11.5ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z",
  pauseFilled: "M428.5-331.5Q440-343 440-360v-240q0-17-11.5-28.5T400-640q-17 0-28.5 11.5T360-600v240q0 17 11.5 28.5T400-320q17 0 28.5-11.5Zm160 0Q600-343 600-360v-240q0-17-11.5-28.5T560-640q-17 0-28.5 11.5T520-600v240q0 17 11.5 28.5T560-320q17 0 28.5-11.5ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z",
  warning: "M109-120q-11 0-20-5.5T75-140q-5-9-5.5-19.5T75-180l370-640q6-10 15.5-15t19.5-5q10 0 19.5 5t15.5 15l370 640q6 10 5.5 20.5T885-140q-5 9-14 14.5t-20 5.5H109Zm69-80h604L480-720 178-200Zm330.5-51.5Q520-263 520-280t-11.5-28.5Q497-320 480-320t-28.5 11.5Q440-297 440-280t11.5 28.5Q463-240 480-240t28.5-11.5Zm0-120Q520-383 520-400v-120q0-17-11.5-28.5T480-560q-17 0-28.5 11.5T440-520v120q0 17 11.5 28.5T480-360q17 0 28.5-11.5ZM480-460Z",
  device: "M280-40q-33 0-56.5-23.5T200-120v-720q0-33 23.5-56.5T280-920h400q33 0 56.5 23.5T760-840v124q18 7 29 22t11 34v80q0 19-11 34t-29 22v404q0 33-23.5 56.5T680-40H280Zm0-80h400v-720H280v720Zm0 0v-720 720Zm228.5-611.5Q520-743 520-760t-11.5-28.5Q497-800 480-800t-28.5 11.5Q440-777 440-760t11.5 28.5Q463-720 480-720t28.5-11.5Z",
  shield: "M467-85q-6-1-12-3-135-45-215-166.5T160-516v-189q0-25 14.5-45t37.5-29l240-90q14-5 28-5t28 5l240 90q23 9 37.5 29t14.5 45v189q0 140-80 261.5T505-88q-6 2-12 3t-13 1q-7 0-13-1Zm13-79q104-33 172-132t68-220v-189l-240-90-240 90v189q0 121 68 220t172 132Zm0-316Z",
  download: "M465-339.5q-7-2.5-13-8.5L308-492q-12-12-11.5-28t11.5-28q12-12 28.5-12.5T365-549l75 75v-286q0-17 11.5-28.5T480-800q17 0 28.5 11.5T520-760v286l75-75q12-12 28.5-11.5T652-548q11 12 11.5 28T652-492L508-348q-6 6-13 8.5t-15 2.5q-8 0-15-2.5ZM240-160q-33 0-56.5-23.5T160-240v-80q0-17 11.5-28.5T200-360q17 0 28.5 11.5T240-320v80h480v-80q0-17 11.5-28.5T760-360q17 0 28.5 11.5T800-320v80q0 33-23.5 56.5T720-160H240Z",
  refresh: "M480-160q-134 0-227-93t-93-227q0-134 93-227t227-93q69 0 132 28.5T720-690v-70q0-17 11.5-28.5T760-800q17 0 28.5 11.5T800-760v200q0 17-11.5 28.5T760-520H560q-17 0-28.5-11.5T520-560q0-17 11.5-28.5T560-600h128q-32-56-87.5-88T480-720q-100 0-170 70t-70 170q0 100 70 170t170 70q68 0 124.5-34.5T692-367q8-14 22.5-19.5t29.5-.5q16 5 23 21t-1 30q-41 80-117 128t-169 48Z",
  open_in_new: "M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h240q17 0 28.5 11.5T480-800q0 17-11.5 28.5T440-760H200v560h560v-240q0-17 11.5-28.5T800-480q17 0 28.5 11.5T840-440v240q0 33-23.5 56.5T760-120H200Zm560-584L416-360q-11 11-28 11t-28-11q-11-11-11-28t11-28l344-344H600q-17 0-28.5-11.5T560-800q0-17 11.5-28.5T600-840h200q17 0 28.5 11.5T840-800v200q0 17-11.5 28.5T800-560q-17 0-28.5-11.5T760-600v-104Z",
  pencil: "M200-200h57l391-391-57-57-391 391v57Zm-40 80q-17 0-28.5-11.5T120-160v-97q0-16 6-30.5t17-25.5l505-504q12-11 26.5-17t30.5-6q16 0 31 6t26 18l55 56q12 11 17.5 26t5.5 30q0 16-5.5 30.5T817-647L313-143q-11 11-25.5 17t-30.5 6h-97Zm600-584-56-56 56 56Zm-141 85-28-29 57 57-29-28Z"
};

export const icon = (name) => svg("svg", { class: "icon", viewBox: "0 -960 960 960", "data-icon": name, "aria-hidden": "true" }, svg("path", { d: ICONS[name] }));

export const iconButton = (name, label, onClick, props = {}) => el("button", { class: "icon-btn", type: "button", ariaLabel: label, onclick: onClick, ...props }, icon(name));

export const glide = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");

const PRESSABLE = ".icon-btn, .btn, .fab, .chip, .list-item.action, label.list-item, .main-switch, .nav-item";
const TOUCH_SLOP = 8;

function ripple(host, x, y) {
  const layer = host.querySelector(":scope > .ripple") || host.appendChild(el("span", { class: "ripple" }));
  const box = layer.getBoundingClientRect();
  const radius = Math.hypot(box.width, box.height) / 2 + 10;
  const timing = (duration, easing = "linear") => ({ duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration, easing, fill: "forwards" });
  const wave = layer.appendChild(el("span", { style: { width: `${radius * 2}px`, height: `${radius * 2}px` } }));
  const grow = wave.animate({ scale: [(Math.max(box.width, box.height) * 0.3) / radius, 1] }, timing(225, "cubic-bezier(0.4, 0, 0.2, 1)"));
  const cx = Math.min(Math.max(x - box.left, 0), box.width);
  const cy = Math.min(Math.max(y - box.top, 0), box.height);
  wave.animate({ translate: [`${cx - radius}px ${cy - radius}px`, `${box.width / 2 - radius}px ${box.height / 2 - radius}px`] }, timing(225));
  const appear = wave.animate({ opacity: [0, 0.1] }, timing(75));
  return () => {
    appear.finish();
    grow.finished.then(() => wave.animate({ opacity: [0.1, 0] }, timing(150)).finished).catch(() => {}).finally(() => wave.remove());
  };
}

addEventListener("pointerdown", (event) => {
  const target = !event.button && event.target instanceof Element ? event.target.closest(PRESSABLE) : null;
  if (!target || target.matches(":disabled")) return;
  const host = target.matches(".nav-item") ? (matchMedia("(width >= 1600px)").matches ? target : target.querySelector(".nav-indicator")) : target;
  const stop = new AbortController();
  let release = null;
  let timer = 0;
  const start = () => (release ??= ripple(host, event.clientX, event.clientY));
  const end = (pressed) => {
    stop.abort();
    clearTimeout(timer);
    if (pressed) start();
    release?.();
  };
  const own = (handler) => (other) => other.pointerId === event.pointerId && handler(other);
  addEventListener("pointerup", own(() => end(true)), { signal: stop.signal });
  addEventListener("pointercancel", own(() => end(false)), { signal: stop.signal });
  addEventListener("pointermove", own((other) => Math.hypot(other.clientX - event.clientX, other.clientY - event.clientY) > TOUCH_SLOP && end(false)), { signal: stop.signal });
  if (event.pointerType === "touch" && host.closest(".view")) timer = setTimeout(start, 100);
  else start();
});

const FOCUSABLE = "button:not(:disabled), a[href]:not([role=tab]), input:not(:disabled)";

const focusables = (node) => [...node.querySelectorAll(FOCUSABLE)];

export function keepFocus(scope, work) {
  const active = document.activeElement;
  const row = active?.closest("[data-key]") || null;
  const spot = active ? focusables(scope).indexOf(active) : -1;
  const inner = row ? focusables(row).indexOf(active) : -1;
  work();
  if (spot < 0 || (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected)) return;
  const twin = row && scope.querySelector(`[data-key="${CSS.escape(row.dataset.key)}"]`);
  const items = focusables(twin || scope);
  items[Math.min(twin ? inner : spot, items.length - 1)]?.focus({ preventScroll: true });
}

let ids = 0;
const uid = () => `id-${++ids}`;

let liveRegion = null;

function announce(message) {
  const target = [...document.querySelectorAll("dialog:modal")].pop() || document;
  if (typeof target.ariaNotify === "function") return target.ariaNotify(message);
  const host = target === document ? document.body : target;
  if (!liveRegion || liveRegion.parentNode !== host) {
    liveRegion?.remove();
    liveRegion = el("div", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });
    host.append(liveRegion);
  }
  liveRegion.textContent = "";
  requestAnimationFrame(() => {
    if (liveRegion) liveRegion.textContent = message;
  });
}

let tip = null;
let tipTimer = 0;

function hideTip() {
  clearTimeout(tipTimer);
  if (tip) tip.remove();
  tip = null;
}

function showTip(target) {
  hideTip();
  if (!target.isConnected) return;
  const node = el("div", {
    class: "tooltip",
    popover: "hint",
    ariaHidden: "true",
    text: target.ariaLabel,
    ontoggle: (event) => {
      if (event.newState === "closed") {
        node.remove();
        if (tip === node) tip = null;
      }
    }
  });
  tip = node;
  document.body.append(node);
  node.showPopover({ source: target });
}

function tipTarget(node) {
  const target = node instanceof Element ? node.closest(".icon-btn[aria-label], .fab[aria-label]") : null;
  if (!target) return null;
  const label = target.querySelector(".fab-label");
  if (label && getComputedStyle(label).display !== "none") return null;
  return target;
}

export function startTooltips() {
  document.addEventListener("pointerover", (event) => {
    const target = event.pointerType === "mouse" ? tipTarget(event.target) : null;
    if (!target || target.contains(event.relatedTarget)) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(target), 500);
  });
  document.addEventListener("pointerout", (event) => {
    const target = event.target instanceof Element ? event.target.closest(".icon-btn, .fab") : null;
    if (target && !target.contains(event.relatedTarget)) hideTip();
  });
  document.addEventListener("focusin", (event) => {
    const target = event.target instanceof Element && event.target.matches(":focus-visible") ? tipTarget(event.target) : null;
    if (!target) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => {
      if (document.activeElement === target && target.matches(":focus-visible") && tipTarget(target)) showTip(target);
    }, 0);
  });
  document.addEventListener("focusout", hideTip);
  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideTip();
  });
  addEventListener("scroll", hideTip, { capture: true, passive: true });
}

const ARROWS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export function startArrowKeys() {
  document.addEventListener("keydown", (event) => {
    const step = ARROWS[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof Element) || event.target.matches("input[type=text]")) return;
    const group = event.target.closest(".list, .chips");
    if (!group) return;
    const items = [...group.querySelectorAll("button:not(:disabled), a[href], input:not(:disabled)")].filter((node) => node.closest(".list, .chips") === group);
    const index = items.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    items[(index + step + items.length) % items.length].focus();
  });
}

const MORPH_MS = 650;
const SPRING_MS = 297;
const TURN_MS = 4666;
const SCALE = 0.038;

function settle(seconds) {
  const omega = Math.sqrt(200);
  const decay = 0.6 * omega;
  const damped = omega * 0.8;
  return 1 - Math.exp(-decay * seconds) * (Math.cos(damped * seconds) + (decay / damped) * Math.sin(damped * seconds));
}

function morph(path, pairs, progress, rotation) {
  const points = [];
  for (let index = 0; index < pairs.length; index += 12) {
    for (let offset = index; offset < index + 6; offset += 1) points.push(Math.round(pairs[offset] + (pairs[offset + 6] - pairs[offset]) * progress));
  }
  const xs = points.filter((_, index) => index % 2 === 0);
  const ys = points.filter((_, index) => index % 2 === 1);
  let d = `M${points[0]} ${points[1]}`;
  for (let index = 0; index < points.length; index += 6) {
    const next = (index + 6) % points.length;
    d += `C${points.slice(index + 2, index + 6).join(" ")} ${points[next]} ${points[next + 1]}`;
  }
  path.setAttribute("d", `${d}Z`);
  path.setAttribute("transform", `rotate(${rotation} 24 24) translate(${24 - ((Math.min(...xs) + Math.max(...xs)) * SCALE) / 2} ${24 - ((Math.min(...ys) + Math.max(...ys)) * SCALE) / 2}) scale(${SCALE})`);
}

function loadingIndicator() {
  const path = svg("path");
  const node = el("div", { class: "loading-indicator", role: "progressbar", ariaLabel: "Loading" }, svg("svg", { viewBox: "0 0 48 48" }, path));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    morph(path, INDETERMINATE[0], 0, 0);
    return node;
  }
  let started = 0;
  const draw = (now) => {
    if (!node.isConnected && started) return;
    started ||= now;
    const elapsed = now - started;
    const step = Math.floor(elapsed / MORPH_MS);
    const time = elapsed % MORPH_MS;
    const amount = time < SPRING_MS ? settle(time / 1000) : 1;
    morph(path, INDETERMINATE[step % INDETERMINATE.length], amount, (step + amount + 1) * 90 + ((elapsed % TURN_MS) / TURN_MS) * 360);
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  return node;
}

export const loading = () => el("div", { class: "loading" }, loadingIndicator());

export function emptyState(symbol, title, message, action) {
  return el("div", { class: "empty" }, [icon(symbol), el("strong", { text: title }), message ? el("p", { text: message }) : null, action]);
}

export function switchInput(checked, onChange) {
  let drag = null;
  let swallow = false;
  const finish = (commit) => {
    if (!drag) return;
    const { id, moved, offset, ac } = drag;
    drag = null;
    ac.abort();
    if (input.hasPointerCapture(id)) input.releasePointerCapture(id);
    input.classList.remove("dragging");
    input.style.removeProperty("--switch-x");
    if (!moved) return;
    swallow = true;
    setTimeout(() => {
      swallow = false;
    }, 0);
    if (!commit) return;
    const next = offset >= 10;
    if (next === input.checked) return;
    input.checked = next;
    onChange(next);
  };
  const input = el("input", {
    type: "checkbox",
    class: "switch",
    role: "switch",
    name: "enabled",
    checked,
    onclick: (event) => {
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
    },
    onchange: (event) => onChange(event.target.checked),
    onpointerdown: (event) => {
      if (event.button !== 0 || input.disabled) return;
      finish(false);
      const ac = new AbortController();
      const base = input.checked ? 20 : 0;
      drag = { id: event.pointerId, startX: event.clientX, base, offset: base, moved: false, ac };
      addEventListener(
        "pointerup",
        (endEvent) => {
          if (drag && endEvent.pointerId === drag.id) finish(true);
        },
        { signal: ac.signal }
      );
      addEventListener(
        "pointercancel",
        (endEvent) => {
          if (drag && endEvent.pointerId === drag.id) finish(false);
        },
        { signal: ac.signal }
      );
    },
    onpointermove: (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (event.pointerType === "mouse" && !(event.buttons & 1)) return finish(false);
      const dx = event.clientX - drag.startX;
      if (!drag.moved) {
        if (Math.abs(dx) <= 4) return;
        drag.moved = true;
        input.setPointerCapture(drag.id);
        input.classList.add("dragging");
      }
      drag.offset = Math.min(20, Math.max(0, drag.base + dx));
      input.style.setProperty("--switch-x", `${drag.offset}px`);
    },
    onlostpointercapture: () => finish(false)
  });
  return input;
}

export const filterChip = (label, selected, onClick) => el("button", { class: selected ? "chip on" : "chip", type: "button", ariaPressed: String(selected), onclick: onClick }, [selected ? icon("check") : null, label]);

export function pageHead(title, subtitle) {
  return el("header", { class: "page-head" }, [
    el("h1", { class: "page-title", text: title }),
    subtitle ? el("p", { class: "page-subtitle", text: subtitle }) : null
  ]);
}

export function setFab(spec) {
  const host = document.getElementById("fab-host");
  if (!spec) return host.replaceChildren();
  const { icon: symbol, label, onClick } = spec;
  host.replaceChildren(
    el(
      "button",
      {
        class: "fab",
        type: "button",
        ariaLabel: label,
        onclick: onClick
      },
      [icon(symbol), el("span", { class: "fab-label", ariaHidden: "true", text: label })]
    )
  );
}

let snackbarTimer = 0;
let snackbarRun = 0;

export function snackbar(message, action, onAction) {
  clearTimeout(snackbarTimer);
  const run = ++snackbarRun;
  const host = document.getElementById("snackbar-host");
  let remaining = action ? 6000 : 4000;
  let started = 0;
  let paused = false;
  let done = false;
  const drop = () => {
    if (run !== snackbarRun) return;
    node.remove();
    snackbarTimer = 0;
    if (!host.children.length && host.matches(":popover-open")) host.hidePopover();
  };
  const dismiss = () => {
    if (done || run !== snackbarRun) return false;
    done = true;
    clearTimeout(snackbarTimer);
    snackbarTimer = 0;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      drop();
      return true;
    }
    node.classList.add("leaving");
    node.addEventListener("transitionend", drop, { once: true });
    setTimeout(drop, 600);
    return true;
  };
  const schedule = () => {
    if (paused || run !== snackbarRun) return;
    started = Date.now();
    snackbarTimer = setTimeout(dismiss, remaining);
  };
  const pause = () => {
    if (paused || !snackbarTimer) return;
    paused = true;
    clearTimeout(snackbarTimer);
    snackbarTimer = 0;
    remaining = Math.max(800, remaining - (Date.now() - started));
  };
  const resume = () => {
    if (!paused || node.classList.contains("leaving")) return;
    paused = false;
    schedule();
  };
  const node = action
    ? el(
        "div",
        {
          class: "snackbar",
          role: "alert",
          onpointerenter: pause,
          onpointerleave: resume,
          onfocusin: pause,
          onfocusout: resume
        },
        [
          el("span", { text: message }),
          el("button", {
            class: "btn text",
            type: "button",
            text: action,
            onclick: () => {
              if (dismiss()) onAction?.();
            }
          })
        ]
      )
    : el("div", { class: "snackbar", text: message });
  if (host.matches(":popover-open")) host.hidePopover();
  host.replaceChildren(node);
  host.showPopover();
  announce(message);
  schedule();
}

let lockedAt = null;

function lockPage(app) {
  if (lockedAt !== null) return;
  const box = app.getBoundingClientRect();
  lockedAt = scrollY;
  document.documentElement.classList.add("locked");
  Object.assign(app.style, { position: "fixed", top: `${box.top}px`, left: "0", right: "0" });
}

function unlockPage(app) {
  if (lockedAt === null) return;
  const top = lockedAt;
  lockedAt = null;
  for (const property of ["position", "top", "left", "right"]) app.style.removeProperty(property);
  document.documentElement.classList.remove("locked");
  scrollTo({ top, behavior: "instant" });
  dispatchEvent(new Event("pageunlocked"));
}

export function closeDialogs() {
  const host = document.getElementById("dialog-host");
  const app = document.getElementById("app");
  const dialogs = host.querySelectorAll("dialog");
  for (const dialog of dialogs) {
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  unlockPage(app);
  if (dialogs.length && !document.querySelector("dialog[open]:not(.retint)")) dispatchEvent(new Event("dialogclosed"));
}

export function openDialog(build, onClose, role = null) {
  const host = document.getElementById("dialog-host");
  const keyboard = Boolean(document.activeElement?.matches(":focus-visible:not(input)"));
  const app = document.getElementById("app");
  const dialog = el("dialog", { class: "dialog", tabIndex: -1, role, closedBy: "any" });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dialog.classList.add("closing");
    const finish = () => {
      if (!dialog.isConnected) return;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (!document.querySelector("dialog[open]:not(.retint)")) dispatchEvent(new Event("dialogclosed"));
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
    } else {
      dialog.addEventListener("transitionend", (event) => {
        if (event.target === dialog && !event.pseudoElement) finish();
      });
      setTimeout(finish, 400);
    }
    if (!host.querySelector(".dialog:not(.closing)")) unlockPage(app);
    if (onClose) onClose();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", close);
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (event) => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    };
    let backdrop = false;
    dialog.addEventListener("pointerdown", (event) => {
      backdrop = event.button === 0 && outside(event);
    });
    dialog.addEventListener("click", (event) => {
      if (backdrop && outside(event)) close();
      backdrop = false;
    });
  }
  append(dialog, build(close));
  const heading = dialog.querySelector("h2");
  if (heading) {
    heading.id ||= uid();
    dialog.setAttribute("aria-labelledby", heading.id);
  }
  host.append(dialog);
  lockPage(app);
  dialog.showModal();
  (dialog.querySelector("input:not([type=radio])") || (keyboard && dialog.querySelector("input[type=radio]:checked, button:not(:disabled), [href]")) || dialog).focus();
}

const dialogActions = (buttons) => el("div", { class: "dialog-actions" }, buttons);

const textButton = (label, props = {}) => el("button", { class: "btn text", type: "button", text: label, ...props });

export function textField(label, props = {}) {
  const input = el("input", { type: "text", name: "value", autocomplete: "off", placeholder: " ", ...props });
  return el("label", { class: "field" }, [input, el("span", { text: label })]);
}

export function fieldError(field, message) {
  const input = field.querySelector("input");
  for (const old of field.querySelectorAll('.field-error, [data-icon="error"]')) old.remove();
  const text = el("div", { class: "field-error", id: uid(), "aria-hidden": "true", text: message });
  const mark = icon("error");
  field.classList.add("error");
  field.append(mark, text);
  input.ariaInvalid = "true";
  input.setAttribute("aria-describedby", text.id);
  announce(message);
  input.addEventListener(
    "input",
    () => {
      field.classList.remove("error");
      mark.remove();
      text.remove();
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    },
    { once: true }
  );
}

export function promptDialog(title, value, { label, action, input: props } = {}) {
  return new Promise((resolve) => {
    let answer = null;
    openDialog(
      (close) => {
        const done = textButton(action, { type: "submit" });
        const input = el("input", { type: "text", name: "value", autocomplete: "off", value: value || "", placeholder: " ", enterKeyHint: "done", ...props });
        const initial = (value || "").trim();
        const check = () => {
          const next = input.value.trim();
          done.disabled = next === initial || !next;
        };
        input.addEventListener("input", check);
        check();
        return el(
          "form",
          {
            onsubmit: (event) => {
              event.preventDefault();
              if (done.disabled) return;
              answer = input.value.trim();
              close();
            }
          },
          [el("h2", { text: title }), el("label", { class: "field" }, [input, el("span", { text: label })]), dialogActions([textButton("Cancel", { onclick: close }), done])]
        );
      },
      () => resolve(answer)
    );
  });
}

export function confirmDialog(title, message, action) {
  return new Promise((resolve) => {
    let answer = false;
    openDialog(
      (close) => [
        el("h2", { text: title }),
        el("p", { text: message }),
        dialogActions([
          textButton("Cancel", { onclick: close }),
          textButton(action, {
            onclick: () => {
              answer = true;
              close();
            }
          })
        ])
      ],
      () => resolve(answer),
      "alertdialog"
    );
  });
}

export function chooseDialog(title, options, current, { onSelect, action = "OK" } = {}) {
  return new Promise((resolve) => {
    let selected = current === undefined ? null : current;
    let answer = null;
    const heading = el("h2", { id: uid(), text: title });
    openDialog(
      (close) => {
        const confirm = onSelect ? null : textButton(action, { disabled: selected === null || selected === current, onclick: () => { answer = selected; close(); } });
        const list = el(
          "div",
          {
            class: "choices",
            role: "radiogroup",
            "aria-labelledby": heading.id,
            onkeydown: onSelect
              ? null
              : (event) => {
                  if (event.key !== "Enter" || confirm.disabled) return;
                  event.preventDefault();
                  answer = selected;
                  close();
                }
          },
          options.map((option) => {
            const input = el("input", {
              type: "radio",
              class: "radio",
              name: "choice",
              checked: option.value === selected,
              onchange: () => {
                selected = option.value;
                if (onSelect) onSelect(selected);
                else confirm.disabled = selected === null || selected === current;
              }
            });
            return el("label", { class: "choice" }, [input, el("span", { text: option.label })]);
          })
        );
        return [heading, list, dialogActions(onSelect ? [textButton(action, { onclick: close })] : [textButton("Cancel", { onclick: close }), confirm])];
      },
      () => resolve(answer)
    );
  });
}
