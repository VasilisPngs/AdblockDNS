import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

const fixtures = new URL("./fixtures/", import.meta.url);
const BUILT = new Set(["./blocklist.txt", "./blocklist-meta.json", "./state-snapshot.json"]);

registerHooks({
  resolve(specifier, context, next) {
    if (BUILT.has(specifier) && context.parentURL?.includes("/src/")) {
      return { url: new URL(specifier, fixtures).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".txt")) {
      return { format: "module", source: `export default ${JSON.stringify(readFileSync(new URL(url), "utf8"))};`, shortCircuit: true };
    }
    if (url.endsWith(".json")) {
      return { format: "module", source: `export default ${readFileSync(new URL(url), "utf8")};`, shortCircuit: true };
    }
    return next(url, context);
  }
});
