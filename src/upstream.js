import { answersQuery } from "./dns.js";

const DOH_TIMEOUT_MS = 2500;
const label = (text) => [text.length, ...new TextEncoder().encode(text)];
const PROBE = Uint8Array.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...label("example"), ...label("com"), 0, 0, 1, 0, 1]);

export function parseResolver(value) {
  const trimmed = String(value || "").trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

export async function resolve(resolver, message) {
  try {
    const response = await fetch(resolver, {
      method: "POST",
      headers: {
        "content-type": "application/dns-message",
        accept: "application/dns-message"
      },
      body: message,
      signal: AbortSignal.timeout(DOH_TIMEOUT_MS)
    });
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
