const ROUTES = [
  { pattern: /^\/$/, name: "home", params: () => ({}) },
  { pattern: /^\/protection$/, name: "protection", params: () => ({}) },
  { pattern: /^\/settings$/, name: "settings", params: () => ({}) },
  { pattern: /^\/settings\/devices\/(\d+)$/, name: "device", params: (match) => ({ id: match[1] }) }
];

let renderer = null;

export function currentRoute() {
  const path = location.pathname;
  for (const route of ROUTES) {
    const match = path.match(route.pattern);
    if (match) return { name: route.name, params: route.params(match) };
  }
  return { name: "home", params: {} };
}

export function navigate(path) {
  if (path !== location.pathname) history.pushState({ back: true }, "", path);
  if (renderer) renderer(false);
}

export function goBack(fallback) {
  if (history.state && history.state.back) return history.back();
  history.replaceState({}, "", fallback);
  if (renderer) renderer(true);
}

export function startRouter(fn) {
  renderer = fn;
  addEventListener("popstate", () => renderer(true));
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-link]");
    if (!link) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = link.getAttribute("href");
    if (!href || !href.startsWith("/")) return;
    event.preventDefault();
    if (href === location.pathname) scrollTo({ top: 0, behavior: "smooth" });
    else navigate(href);
  });
  renderer(false);
}
