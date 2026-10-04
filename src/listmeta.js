export const HOST = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/;

const VERSION = /^[!#]\s*Version:\s*(.+)$/im;
const MODIFIED = /^[!#]\s*(?:Last modified|Last updated|Updated):\s*(.+)$/im;

export function listVersion(head, headers) {
  const match = head.match(VERSION) || head.match(MODIFIED);
  return match ? match[1].trim() : headers.get("etag") || headers.get("last-modified") || null;
}
