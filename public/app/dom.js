export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (value === false && typeof node[key] !== "boolean") continue;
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

export function breakable(text) {
  return text.split(/(?<=[./])/).flatMap((part, index) => (index ? [document.createElement("wbr"), part] : [part]));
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
  const paths = { chevron: "M9.5 6l6 6-6 6", back: "M14.5 6l-6 6 6 6", close: "M6.5 6.5l11 11M17.5 6.5l-11 11" };
  return svg("svg", { class: "icon", viewBox: "0 0 24 24" }, svg("path", { d: paths[name] }));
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
  if (host.matches(":popover-open")) host.hidePopover();
  host.append(node);
  host.showPopover();
  const drop = () => {
    node.remove();
    if (!host.children.length && host.matches(":popover-open")) host.hidePopover();
  };
  setTimeout(() => {
    node.classList.add("leaving");
    node.addEventListener("transitionend", drop, { once: true });
    setTimeout(drop, 600);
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
  const sheet = el("div", { class: "sheet" }, el("div", { class: "sheet-grabber" }));
  const dialog = el("dialog", { class: "sheet-backdrop" }, sheet);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dialog.classList.add("closing");
    const finish = () => {
      if (!dialog.isConnected) return;
      dialog.close();
      dialog.remove();
    };
    sheet.addEventListener("transitionend", (event) => {
      if (event.target === sheet) finish();
    });
    setTimeout(finish, 700);
    if (!host.querySelector(".sheet-backdrop:not(.closing)")) unlockPage(app);
    if (onClose) onClose();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", close);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  dragToClose(sheet, dialog, close);
  append(sheet, build(close));
  const focusable = sheet.querySelector("input, select, textarea, button");
  (focusable && (focusAlways || !matchMedia("(pointer: coarse)").matches) ? focusable : dialog).autofocus = true;
  host.append(dialog);
  lockPage(app);
  dialog.showModal();
  return close;
}

export function confirmSheet(title, message, confirmLabel) {
  return new Promise((resolve) => {
    let answer = false;
    openSheet(
      (close) => [
        el("div", { class: "sheet-head" }, [el("h2", { text: title }), el("p", { class: "tiny", text: message })]),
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
