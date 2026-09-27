import { answersQuery } from "./dns.js";

const RESOLVER = "https://cloudflare-dns.com/dns-query";
const DOH_TIMEOUT = 2500;

export async function resolve(message) {
  try {
    const response = await fetch(RESOLVER, {
      method: "POST",
      headers: {
        "content-type": "application/dns-message",
        accept: "application/dns-message"
      },
      body: message,
      signal: AbortSignal.timeout(DOH_TIMEOUT)
    });
    if (!response.ok) throw new Error(`upstream_http_${response.status}`);
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.length < 12) throw new Error("upstream_short");
    if (!answersQuery(message, body)) throw new Error("upstream_mismatch");
    return { body, failure: null };
  } catch (error) {
    return { body: null, failure: String(error && error.message).slice(0, 60) };
  }
}
