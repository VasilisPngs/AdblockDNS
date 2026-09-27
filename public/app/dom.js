import { t } from "./i18n.js";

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
  const paths = { close: "M7 7l10 10M17 7L7 17", edit: "M13.5 6.5l4 4M5 19l1-4.5 9.2-9.2a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L9.5 18z" };
  return svg("svg", { class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: paths[name] }));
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
        "aria-label": t("clearSearch"),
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

function openSheet(build, onClose, focusAlways = false) {
  const host = document.getElementById("sheet-host");
  const app = document.getElementById("app");
  const opener = document.activeElement;
  const sheet = el("div", { class: "sheet", role: "dialog", "aria-modal": "true" });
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
    app.inert = false;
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
  append(sheet, build(close));
  const title = sheet.querySelector("h2");
  if (title) {
    title.id = "sheet-title";
    sheet.setAttribute("aria-labelledby", title.id);
  }
  host.append(backdrop);
  app.inert = true;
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
          el("button", { class: "btn grow", type: "button", text: t("cancel"), onclick: close }),
          el("button", {
            class: "btn danger grow",
            type: "button",
            text: confirmLabel || t("remove"),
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

export function promptSheet(title, value, confirmLabel) {
  return new Promise((resolve) => {
    let answer = null;
    openSheet(
      (close) => {
        const input = el("input", { type: "text", autocomplete: "off", value, enterKeyHint: "done" });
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
            el("button", { class: "btn grow", type: "button", text: t("cancel"), onclick: close }),
            el("button", { class: "btn primary grow", type: "submit", text: confirmLabel })
          ])
        ]);
      },
      () => resolve(answer),
      true
    );
  });
}
