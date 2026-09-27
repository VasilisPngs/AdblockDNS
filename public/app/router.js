const ROUTES = { "/": "home", "/protection": "protection", "/settings": "settings" };

let renderer = null;

export const currentRoute = () => ROUTES[location.pathname] || "home";

function navigate(path) {
  if (path === location.pathname) {
    scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  history.pushState({}, "", path);
  if (renderer) renderer();
}

export function startRouter(fn) {
  renderer = fn;
  addEventListener("popstate", () => renderer());
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-link]");
    if (!link) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = link.getAttribute("href");
    if (!href || !href.startsWith("/")) return;
    event.preventDefault();
    navigate(href);
  });
  renderer();
}
