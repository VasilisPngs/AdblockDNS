export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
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

function svg(tag, props = {}, children = []) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  for (const child of [].concat(children)) node.append(child);
  return node;
}

export function icon(name) {
  const paths = { close: "M7 7l10 10M17 7L7 17", chevron: "M9.5 6l6 6-6 6" };
  return svg("svg", { class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: paths[name] }));
}

const NATIVE_SWITCH = "switch" in HTMLInputElement.prototype;

export function switchInput(checked, onChange) {
  return el("input", {
    type: "checkbox",
    switch: true,
    class: NATIVE_SWITCH ? "switch-input native" : "switch-input",
    checked,
    onchange: (event) => onChange(event.target.checked)
  });
}

export function searchField(props) {
  const { class: extra, ...rest } = props;
  const input = el("input", { type: "search", ...rest });
  return el("div", { class: extra ? `search-field ${extra}` : "search-field" }, [
    input,
    el(
      "button",
      {
        class: "search-clear",
        type: "button",
        "aria-label": "Clear search",
        onclick: () => {
          input.value = "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.focus();
        }
      },
      icon("close")
    )
  ]);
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

export function clear(node) {
  while (node.firstChild) node.firstChild.remove();
  return node;
}

export function toast(message) {
  const host = document.getElementById("toast-host");
  const node = el("div", { class: "toast", text: message });
  host.append(node);
  setTimeout(() => {
    node.classList.add("leaving");
    node.addEventListener("transitionend", () => node.remove(), { once: true });
    setTimeout(() => node.remove(), 600);
  }, 2200);
}

let lockedAt = null;

function lockPage(app) {
  if (lockedAt !== null) return;
  const box = app.getBoundingClientRect();
  lockedAt = scrollY;
  document.documentElement.classList.add("locked");
  Object.assign(app.style, { position: "fixed", top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px` });
}

function unlockPage(app) {
  if (lockedAt === null) return;
  const top = lockedAt;
  lockedAt = null;
  for (const property of ["position", "top", "left", "width"]) app.style.removeProperty(property);
  document.documentElement.classList.remove("locked");
  scrollTo({ top, behavior: "instant" });
}

function dragToClose(sheet, backdrop, close) {
  let drag = null;
  const settle = () => {
    for (const node of [sheet, backdrop]) node.style.removeProperty("transition");
    sheet.style.removeProperty("transform");
    backdrop.style.removeProperty("opacity");
  };
  sheet.addEventListener(
    "touchstart",
    (event) => {
      drag = event.touches.length === 1 && !event.target.closest("textarea") ? { y: event.touches[0].clientY, dy: 0, v: 0, at: event.timeStamp, active: false } : null;
    },
    { passive: true }
  );
  sheet.addEventListener(
    "touchmove",
    (event) => {
      if (!drag) return;
      const dy = event.touches[0].clientY - drag.y;
      if (!drag.active) {
        if (sheet.scrollTop > 0 || dy < -6) drag = null;
        if (!drag || dy < 6) return;
        drag.active = true;
        for (const node of [sheet, backdrop]) node.style.transition = "none";
      }
      event.preventDefault();
      const next = Math.max(0, dy);
      drag.v = (next - drag.dy) / Math.max(1, event.timeStamp - drag.at);
      drag.at = event.timeStamp;
      drag.dy = next;
      sheet.style.transform = `translateY(${next}px)`;
      backdrop.style.opacity = String(1 - Math.min(1, next / sheet.offsetHeight) * 0.6);
    },
    { passive: false }
  );
  const release = (event) => {
    const flick = drag && drag.v > 0.5 && event.timeStamp - drag.at < 100;
    const done = drag && drag.active && (drag.dy > Math.min(sheet.offsetHeight / 2, 200) || flick);
    const moved = drag && drag.active;
    drag = null;
    if (!moved) return;
    settle();
    if (done) close();
  };
  sheet.addEventListener("touchend", release);
  sheet.addEventListener("touchcancel", () => {
    if (drag && drag.active) settle();
    drag = null;
  });
}

export function openSheet(build, onClose, focusAlways = false) {
  const host = document.getElementById("sheet-host");
  const app = document.getElementById("app");
  const opener = document.activeElement;
  const sheet = el("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, el("div", { class: "sheet-grabber", "aria-hidden": "true" }));
  const backdrop = el("div", { class: "sheet-backdrop" }, sheet);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.classList.add("closing");
    sheet.addEventListener("transitionend", (event) => {
      if (event.target === sheet) backdrop.remove();
    });
    setTimeout(() => backdrop.remove(), 700);
    document.removeEventListener("keydown", onKey);
    if (!host.querySelector(".sheet-backdrop:not(.closing)")) {
      app.inert = false;
      unlockPage(app);
    }
    if (opener && opener.isConnected && !matchMedia("(pointer: coarse)").matches) opener.focus();
    if (onClose) onClose();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", onKey);
  dragToClose(sheet, backdrop, close);
  append(sheet, build(close));
  const title = sheet.querySelector("h2");
  if (title) {
    title.id = `sheet-title-${host.children.length}`;
    sheet.setAttribute("aria-labelledby", title.id);
  }
  host.append(backdrop);
  app.inert = true;
  lockPage(app);
  const focusable = sheet.querySelector("input, select, button");
  if (focusable && (focusAlways || !matchMedia("(pointer: coarse)").matches)) focusable.focus();
  return close;
}

export function confirmSheet(title, message, confirmLabel) {
  return new Promise((resolve) => {
    let answer = false;
    openSheet(
      (close) => [
        el("h2", { text: title }),
        el("p", { class: "muted", text: message }),
        el("div", { class: "row" }, [
          el("button", { class: "btn grow", type: "button", text: "Cancel", onclick: close }),
          el("button", {
            class: "btn danger grow",
            type: "button",
            text: confirmLabel || "Remove",
            onclick: () => {
              answer = true;
              close();
            }
          })
        ])
      ],
      () => resolve(answer)
    );
  });
}

export function promptSheet(title, value, confirmLabel, placeholder) {
  return new Promise((resolve) => {
    let answer = null;
    openSheet(
      (close) => {
        const input = el("input", { type: "text", autocomplete: "off", value, placeholder, enterKeyHint: "done" });
        return el("form", {
          onsubmit: (event) => {
            event.preventDefault();
            answer = input.value.trim() || null;
            close();
          }
        }, [
          el("h2", { text: title }),
          input,
          el("div", { class: "row" }, [
            el("button", { class: "btn grow", type: "button", text: "Cancel", onclick: close }),
            el("button", { class: "btn primary grow", type: "submit", text: confirmLabel })
          ])
        ]);
      },
      () => resolve(answer),
      true
    );
  });
}
