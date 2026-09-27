export const LOCALE = "en-GB";

export function relativeTime(value) {
  if (!value) return "Never used";
  const elapsed = Date.now() - value;
  if (elapsed < 60000) return "just now";
  const format = new Intl.RelativeTimeFormat(LOCALE, { numeric: "always" });
  if (elapsed < 3600000) return format.format(-Math.floor(elapsed / 60000), "minute");
  if (elapsed < 86400000) return format.format(-Math.floor(elapsed / 3600000), "hour");
  return format.format(-Math.floor(elapsed / 86400000), "day");
}

export function dayLabel(value) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(value);
  day.setHours(0, 0, 0, 0);
  const offset = Math.round((day - today) / 86400000);
  if (offset === 0) return "";
  const label = offset === -1
    ? new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" }).format(-1, "day")
    : new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" }).format(value);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
