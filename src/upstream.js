import { answersQuery } from "./dns.js";

const DOH_TIMEOUT_MS = 2500;
const label = (text) => [text.length, ...new TextEncoder().encode(text)];
const PROBE = Uint8Array.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...label("example"), ...label("com"), 0, 0, 1, 0, 1]);

export function isPublicHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (!host || host.includes(":") || !host.includes(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b, c, d] = ipv4.slice(1).map(Number);
    if (a > 255 || b > 255 || c > 255 || d > 255) return false;
    if (a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return false;
  }
  return true;
}

export function parseResolver(value) {
  const trimmed = String(value || "").trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return isPublicHost(parsed.hostname) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const MAX_REDIRECTS = 5;

export async function resolve(resolver, message) {
  try {
    let current = parseResolver(resolver);
    if (!current) throw new Error("upstream_redirect");
    const signal = AbortSignal.timeout(DOH_TIMEOUT_MS);
    let response = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      response = await fetch(current, {
        method: "POST",
        headers: {
          "content-type": "application/dns-message",
          accept: "application/dns-message"
        },
        body: message,
        redirect: "manual",
        signal
      });
      if (response.status !== 307 && response.status !== 308) break;
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || hop === MAX_REDIRECTS) throw new Error("upstream_redirect");
      let next = null;
      try {
        next = new URL(location, current);
      } catch {}
      if (!next || next.protocol !== "https:" || !isPublicHost(next.hostname)) throw new Error("upstream_redirect");
      current = next.toString();
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Error("upstream_redirect");
    }
    if (response.url) {
      let final = null;
      try {
        final = new URL(response.url);
      } catch {}
      if (!final || final.protocol !== "https:" || !isPublicHost(final.hostname)) {
        await response.body?.cancel();
        throw new Error("upstream_redirect");
      }
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`upstream_http_${response.status}`);
    }
    const body = await response.bytes();
    if (body.length < 12) throw new Error("upstream_short");
    if (!answersQuery(message, body)) throw new Error("upstream_mismatch");
    return { body, failure: null };
  } catch (error) {
    return { body: null, failure: String(error && error.message).slice(0, 60) };
  }
}

export async function probe(resolver) {
  const { body } = await resolve(resolver, PROBE);
  return Boolean(body && body[2] & 0x80 && (body[3] & 0x0f) === 0);
}
