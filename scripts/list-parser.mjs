import { HOST } from "../src/listmeta.js";

const HOSTS_PREFIX = /^(0\.0\.0\.0|127\.0\.0\.1|::1?)\s+/;
const NUMERIC_TLD = /\.\d+$/;
const NON_ASCII = /[^\x00-\x7f]/;

function normalizeHost(raw) {
  let host = raw.toLowerCase().replace(/\.$/, "");
  if (NON_ASCII.test(host)) {
    if (/[/?:@\s]/.test(host)) return "";
    try {
      host = new URL(`http://${host}`).hostname;
    } catch {
      return "";
    }
  }
  return HOST.test(host) && !NUMERIC_TLD.test(host) ? host : "";
}

export function parseList(text) {
  const hosts = new Set();
  const allow = new Set();
  const important = new Set();
  const importantAllow = new Set();
  let skipped = 0;
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("!") || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
    const clean = trimmed.replace(/\s+[#!].*$/, "").trim();
    let body = clean;
    let exception = false;
    if (body.startsWith("@@")) {
      exception = true;
      body = body.slice(2);
    }
    let isImportant = false;
    const dollar = body.indexOf("$");
    if (dollar !== -1) {
      const modifiers = body
        .slice(dollar + 1)
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
      if (modifiers.length === 0 || modifiers.some((item) => item !== "important")) {
        skipped += 1;
        continue;
      }
      isImportant = true;
      body = body.slice(0, dollar);
    }
    if (body.startsWith("||")) body = body.slice(2);
    else if (body.startsWith("*.")) body = body.slice(2);
    if (body.endsWith("^")) body = body.slice(0, -1);
    if (!exception && HOSTS_PREFIX.test(body)) {
      const parts = body.split(/\s+/).slice(1);
      let added = 0;
      for (const part of parts) {
        const host = normalizeHost(part);
        if (host) {
          hosts.add(host);
          added += 1;
        }
      }
      if (added === 0) skipped += 1;
      continue;
    }
    const host = normalizeHost(body);
    if (!host) {
      skipped += 1;
      continue;
    }
    if (exception) {
      allow.add(host);
      if (isImportant) importantAllow.add(host);
    } else {
      hosts.add(host);
      if (isImportant) important.add(host);
    }
  }
  return { hosts, allow, important, importantAllow, skipped };
}

export function collapse(hosts, stop = null) {
  const kept = [];
  for (const host of [...hosts].sort()) {
    let parent = host;
    let covered = false;
    let dot = parent.indexOf(".");
    while (dot !== -1) {
      parent = parent.slice(dot + 1);
      if (!parent.includes(".")) break;
      if (stop && stop.has(parent)) break;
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
