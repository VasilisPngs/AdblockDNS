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
  const paths = {
    chevron: "M9.5 6l6 6-6 6",
    back: "M14.5 6l-6 6 6 6",
    close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
    check: "M6 13.1L10.2 18L18 6",
    trash: "M4.5 6.5h15M9.5 6.5v-2c0-.6.4-1 1-1h3c.6 0 1 .4 1 1v2M6.5 6.5l.9 12.6c.1.8.7 1.4 1.5 1.4h6.2c.8 0 1.4-.6 1.5-1.4l.9-12.6M10 10.5v6M14 10.5v6",
    list: "M9.5 6.5h10M9.5 12h10M9.5 17.5h10M4.75 5.25a1.25 1.25 0 1 1 0 2.5a1.25 1.25 0 1 1 0-2.5ZM4.75 10.75a1.25 1.25 0 1 1 0 2.5a1.25 1.25 0 1 1 0-2.5ZM4.75 16.25a1.25 1.25 0 1 1 0 2.5a1.25 1.25 0 1 1 0-2.5Z",
    clock: "M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17ZM12 7.5V12l3 2.5",
    search: "M10.5 4a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13ZM15.5 15.5L20 20",
    pause: "M12 3.5a8.5 8.5 0 1 1 0 17a8.5 8.5 0 1 1 0-17ZM10 9v6M14 9v6",
    device: "M8.5 2.75h7a2 2 0 0 1 2 2v14.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V4.75a2 2 0 0 1 2-2ZM10.75 18.25h2.5",
    shield: "M12 3.25l7 2.75v5.6c0 4.35-2.95 7.95-7 9.15c-4.05-1.2-7-4.8-7-9.15V6Z",
    warning: "M10.3 4.7a2 2 0 0 1 3.4 0l7.3 12.6a2 2 0 0 1-1.7 3H4.7a2 2 0 0 1-1.7-3ZM12 9.5v4.25M12 16.75v.25"
  };
  return svg("svg", { class: "icon", viewBox: "0 0 24 24", "data-icon": name }, svg("path", { d: paths[name] }));
}

export function spinner() {
  return el("div", { class: "spinner" }, el("div", { class: "spinner-wheel" }, Array.from({ length: 8 }, (_, index) => el("span", { style: `transform: rotate(${index * 45}deg); animation-delay: ${-((8 - index) % 8) * 125}ms` }))));
}

export function emptyState(symbol, title, message, action) {
  return el("div", { class: "empty" }, [icon(symbol), el("strong", { text: title }), el("p", { text: message }), action]);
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

const SWIPE_REVEAL = 96;
let openSwipe = null;

document.addEventListener(
  "pointerdown",
  (event) => {
    if (openSwipe && !openSwipe.wrap.contains(event.target)) openSwipe.close();
  },
  true
);

export const editHide = (node) => el("div", { class: "edit-hide" }, el("div", {}, node));

export const editMode = () => Boolean(history.state && history.state.editing);

export function setEditMode(view, on) {
  if (!on && openSwipe) openSwipe.close();
  history.replaceState({ ...history.state, editing: on }, "");
  view.toggleAttribute("data-editing", on);
}

export function swipeAction(content, label, onAction, confirm) {
  const action = el("button", { class: "swipe-action", type: "button", text: label });
  const wrap = el("div", { class: "swipe" }, [action, content]);
  let offset = 0;
  let start = null;
  let dragging = false;
  let swallow = false;
  const rest = () => {
    wrap.classList.remove("swiping");
    wrap.dispatchEvent(new Event("swipeend", { bubbles: true }));
  };
  const move = (x, animate) => {
    const from = offset;
    offset = x;
    content.style.transition = animate ? "" : "none";
    content.style.transform = x ? `translateX(${x}px)` : "";
    if (x !== 0 || !animate) wrap.classList.add("swiping");
    else if (from === 0) rest();
  };
  const close = () => {
    move(0, true);
    wrap.classList.remove("revealed");
    if (openSwipe && openSwipe.wrap === wrap) openSwipe = null;
  };
  wrap.reveal = () => {
    if (openSwipe && openSwipe.wrap !== wrap) openSwipe.close();
    move(-SWIPE_REVEAL, true);
    wrap.classList.add("revealed");
    openSwipe = { wrap, close };
  };
  const commit = async () => {
    if (confirm && !(await confirm(wrap))) return close();
    openSwipe = null;
    move(-wrap.offsetWidth, true);
    const collapse = wrap.animate([{ height: `${wrap.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0 }], {
      duration: 260,
      delay: 140,
      easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
      fill: "forwards"
    });
    await collapse.finished;
    wrap.classList.remove("swiping");
    if ((await onAction()) !== false) return;
    collapse.cancel();
    wrap.classList.add("swiping");
    move(0, true);
  };
  content.addEventListener("transitionend", (event) => {
    if (event.target === content && offset === 0) rest();
  });
  action.addEventListener("click", commit);
  wrap.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || event.target === action || event.target.closest(".drag-handle")) return;
    start = { x: event.clientX, y: event.clientY, from: offset, id: event.pointerId };
    dragging = false;
  });
  wrap.addEventListener("pointermove", (event) => {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragging) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) start = null;
      if (!start || Math.abs(dx) < 10) return;
      dragging = true;
      wrap.setPointerCapture(event.pointerId);
      if (openSwipe && openSwipe.wrap !== wrap) openSwipe.close();
    }
    move(Math.min(0, start.from + dx), false);
  });
  const release = (event) => {
    if (!start || event.pointerId !== start.id) return;
    start = null;
    if (!dragging) return;
    dragging = false;
    swallow = true;
    setTimeout(() => {
      swallow = false;
    }, 0);
    if (offset < -Math.max(SWIPE_REVEAL * 2, wrap.offsetWidth * 0.55)) return commit();
    if (offset < -SWIPE_REVEAL / 2) return wrap.reveal();
    close();
  };
  wrap.addEventListener("pointerup", release);
  wrap.addEventListener("pointercancel", release);
  wrap.addEventListener(
    "click",
    (event) => {
      if (event.target === action) return;
      if (swallow || offset !== 0) {
        event.preventDefault();
        event.stopPropagation();
        if (!swallow) close();
      }
    },
    true
  );
  return wrap;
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

function dragToClose(sheet, close) {
  let drag = null;
  const settle = () => {
    sheet.style.removeProperty("transition");
    sheet.style.removeProperty("transform");
  };
  sheet.addEventListener(
    "touchstart",
    (event) => {
      drag = event.touches.length === 1 ? { y: event.touches[0].clientY, dy: 0, v: 0, at: event.timeStamp, active: false } : null;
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
        sheet.style.transition = "none";
      }
      event.preventDefault();
      const next = Math.max(0, dy);
      drag.v = (next - drag.dy) / Math.max(1, event.timeStamp - drag.at);
      drag.at = event.timeStamp;
      drag.dy = next;
      sheet.style.transform = `translateY(${next}px)`;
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
  const dialog = el("dialog", { class: "sheet-backdrop", tabIndex: -1 }, sheet);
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
  dragToClose(sheet, close);
  append(sheet, build(close));
  const field = sheet.querySelector("input, select");
  host.append(dialog);
  lockPage(app);
  dialog.showModal();
  (field && (focusAlways || !matchMedia("(pointer: coarse)").matches) ? field : dialog).focus();
  return close;
}

function menuItem(item, close) {
  return el("button", { class: item.danger ? "menu-item danger" : "menu-item", type: "button", onclick: () => close(item.onSelect) }, [
    icon(item.icon),
    el("span", { class: "menu-label", text: item.label })
  ]);
}

const rootLength = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

function popMenu(anchor, sections, { title, message, onClose } = {}) {
  const host = document.getElementById("sheet-host");
  const box = anchor.getBoundingClientRect();
  const dialog = el("dialog", { class: "menu-backdrop", tabIndex: -1 });
  let closed = false;
  const close = (after) => {
    if (closed) return;
    closed = true;
    dialog.classList.add("closing");
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      if (after) after();
      if (onClose) onClose();
    };
    menu.addEventListener("transitionend", (event) => {
      if (event.target === menu) finish();
    });
    setTimeout(finish, 400);
  };
  const menu = el("div", { class: "menu" }, [
    title ? el("div", { class: "menu-head" }, [el("strong", { text: title }), message ? el("span", { text: message }) : null]) : null,
    ...sections.map((items) => el("div", { class: "menu-section" }, items.map((item) => menuItem(item, close))))
  ]);
  const width = document.documentElement.clientWidth;
  if (box.left + box.width / 2 < width / 2) {
    menu.style.left = `${box.left}px`;
    menu.classList.add("from-left");
  } else {
    menu.style.right = `${width - box.right}px`;
  }
  dialog.append(menu);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("pointerdown", (event) => {
    if (event.target === dialog) close();
  });
  host.append(dialog);
  dialog.showModal();
  dialog.focus();
  const below = innerHeight - rootLength("--tabbar") - 16 - box.bottom;
  const above = box.top - rootLength("--topbar") - 16;
  if (menu.offsetHeight > below && above > below) {
    menu.style.bottom = `${innerHeight - box.top + 8}px`;
    menu.classList.add("from-bottom");
  } else {
    menu.style.top = `${box.bottom + 8}px`;
  }
}

export function confirmAction(anchor, title, message, label) {
  return new Promise((resolve) => {
    popMenu(anchor, [[{ icon: "trash", label, danger: true, onSelect: () => resolve(true) }]], { title, message, onClose: () => resolve(false) });
  });
}

export function sheetBar(title, close, done) {
  return el("div", { class: "sheet-bar" }, [
    close ? el("button", { class: "bar-btn", type: "button", onclick: close }, icon("close")) : el("span"),
    el("h2", { text: title }),
    done || el("span")
  ]);
}

export const checkButton = (props) => el("button", { class: "bar-btn primary", type: "submit", ...props }, icon("check"));

export function promptSheet(title, value, options = {}) {
  return new Promise((resolve) => {
    let answer = null;
    openSheet(
      (close) => {
        const done = checkButton();
        const field = el("input", { type: "text", autocomplete: "off", value: value || "", placeholder: options.placeholder, enterKeyHint: "done" });
        const initial = (value || "").trim();
        const check = () => {
          const next = field.value.trim();
          done.disabled = next === initial || (options.required && !next);
        };
        field.addEventListener("input", check);
        check();
        return el("form", {
          onsubmit: (event) => {
            event.preventDefault();
            if (done.disabled) return;
            answer = field.value.trim();
            close();
          }
        }, [sheetBar(title, close, done), field]);
      },
      () => resolve(answer),
      true
    );
  });
}
