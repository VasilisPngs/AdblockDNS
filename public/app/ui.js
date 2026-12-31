import { INDETERMINATE } from "./shapes.js";
import { el, append, svg, icon, uid, announce } from "./dom.js";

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
  snackbarTimer = 0;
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

function lockPage() {
  if (lockedAt !== null) return;
  const app = document.getElementById("app");
  const box = app.getBoundingClientRect();
  lockedAt = scrollY;
  document.documentElement.classList.add("locked");
  Object.assign(app.style, { position: "fixed", top: `${box.top}px`, left: "0", right: "0" });
}

function unlockPage() {
  if (lockedAt === null) return;
  const app = document.getElementById("app");
  const top = lockedAt;
  lockedAt = null;
  for (const property of ["position", "top", "left", "right"]) app.style.removeProperty(property);
  document.documentElement.classList.remove("locked");
  scrollTo({ top, behavior: "instant" });
  dispatchEvent(new Event("pageunlocked"));
}

export function closeDialogs() {
  const host = document.getElementById("dialog-host");
  const dialogs = host.querySelectorAll("dialog");
  for (const dialog of dialogs) {
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  unlockPage();
  if (dialogs.length && !document.querySelector("dialog[open]:not(.retint)")) dispatchEvent(new Event("dialogclosed"));
}

export function openDialog(build, onClose, role = null) {
  const host = document.getElementById("dialog-host");
  const keyboard = Boolean(document.activeElement?.matches(":focus-visible:not(input)"));
  const dialog = el("dialog", { class: "dialog", tabIndex: -1, role, closedBy: "any" });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const active = document.activeElement;
    if (active && dialog.contains(active) && ["INPUT", "TEXTAREA"].includes(active.tagName)) active.blur();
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
    if (!host.querySelector(".dialog:not(.closing)")) unlockPage();
    if (onClose) onClose();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", close);
  append(dialog, build(close));
  const heading = dialog.querySelector("h2");
  if (heading) {
    heading.id ||= uid();
    dialog.setAttribute("aria-labelledby", heading.id);
  }
  host.append(dialog);
  lockPage();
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
