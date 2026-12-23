export const LOCALE = "en-GB";

const RELATIVE_ALWAYS = new Intl.RelativeTimeFormat(LOCALE, { numeric: "always" });
const RELATIVE_AUTO = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
const DAY_FORMAT = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" });

export function relativeTime(value) {
  const elapsed = Date.now() - value;
  if (!Number.isFinite(elapsed)) return "";
  if (elapsed < 60000) return "just now";
  if (elapsed < 3600000) return RELATIVE_ALWAYS.format(-Math.floor(elapsed / 60000), "minute");
  if (elapsed < 86400000) return RELATIVE_ALWAYS.format(-Math.floor(elapsed / 3600000), "hour");
  return RELATIVE_ALWAYS.format(-Math.floor(elapsed / 86400000), "day");
}

export function dayLabel(value) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(value);
  day.setHours(0, 0, 0, 0);
  const offset = Math.round((day - today) / 86400000);
  if (offset === 0) return "";
  const label = offset === -1 ? RELATIVE_AUTO.format(-1, "day") : DAY_FORMAT.format(value);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
