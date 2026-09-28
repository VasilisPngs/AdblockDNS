const DOMAIN = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/;
const HOSTS_PREFIX = /^(0\.0\.0\.0|127\.0\.0\.1|::1?)\s+/;

export function parseList(text) {
  const hosts = new Set();
  let skipped = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || line.startsWith("#") || line.startsWith("[")) continue;
    let body = (line.startsWith("||") ? line.slice(2) : line).replace(/\^$/, "");
    if (HOSTS_PREFIX.test(body)) body = body.split(/\s+/)[1] || "";
    const host = body.toLowerCase().replace(/\.$/, "");
    if (DOMAIN.test(host)) hosts.add(host);
    else skipped += 1;
  }
  return { hosts, skipped };
}

export function collapse(hosts) {
  const kept = [];
  for (const host of [...hosts].sort()) {
    let parent = host;
    let covered = false;
    let dot = parent.indexOf(".");
    while (dot !== -1) {
      parent = parent.slice(dot + 1);
      if (!parent.includes(".")) break;
      if (hosts.has(parent)) {
        covered = true;
        break;
      }
      dot = parent.indexOf(".");
    }
    if (!covered) kept.push(host);
  }
  return kept;
}
