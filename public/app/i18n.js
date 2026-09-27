const STORAGE_KEY = "adblock.lang";
const LANGUAGES = ["en", "el"];

const STRINGS = {
  tabHome: ["Home", "Αρχική"],
  tabProtection: ["Protection", "Προστασία"],
  tabSettings: ["Settings", "Ρυθμίσεις"],

  statusOn: ["Active", "Ενεργό"],
  statusOff: ["Paused", "Σε παύση"],
  statusLoading: ["Loading", "Φόρτωση"],
  statusFailed: ["Offline", "Χωρίς σύνδεση"],
  statusSignIn: ["Sign in", "Σύνδεση"],

  signInTitle: ["Sign in", "Σύνδεση"],
  signInNote: [
    "The dashboard is private. Your devices keep resolving DNS either way.",
    "Ο πίνακας είναι ιδιωτικός. Οι συσκευές σου συνεχίζουν κανονικά."
  ],

  protection: ["Protection", "Προστασία"],
  protectionOn: ["Protection is enabled", "Προστασία ενεργή"],
  protectionOff: ["Protection is disabled", "Προστασία ανενεργή"],

  listBuilt: ["Updated {when}", "Ενημερώθηκε {when}"],

  noActivity: ["No queries yet.", "Κανένα ερώτημα ακόμα."],
  noMatches: ["No matching queries.", "Κανένα ερώτημα δεν ταιριάζει."],
  loggingOff: ["Query logging is off.", "Η καταγραφή ερωτημάτων είναι ανενεργή."],
  offlineNote: ["The dashboard could not load.", "Ο πίνακας δεν φόρτωσε."],
  retry: ["Try again", "Δοκίμασε ξανά"],

  logTitle: ["Query log", "Αρχείο ερωτημάτων"],
  filterAll: ["All", "Όλα"],
  filterBlocked: ["Blocked", "Αποκλεισμένα"],
  filterAllowed: ["Allowed", "Επιτρεπόμενα"],
  searchDomains: ["Search last 24 hours", "Αναζήτηση τελευταίου 24ώρου"],
  deviceFilter: ["Device", "Συσκευή"],
  allDevices: ["All devices", "Όλες οι συσκευές"],
  actionAllow: ["Allow", "Να επιτρέπεται"],
  actionBlock: ["Block", "Αποκλεισμός"],
  actionClear: ["Remove rule", "Αφαίρεση κανόνα"],
  ruleState: ["Rule: {action}", "Κανόνας: {action}"],
  ruleAdded: ["Rule saved", "Ο κανόνας αποθηκεύτηκε"],
  ruleRemoved: ["Rule removed", "Ο κανόνας αφαιρέθηκε"],
  viaList: ["Blocked by a blocklist", "Αποκλείστηκε από λίστα"],
  viaCname: ["Blocked by CNAME", "Αποκλείστηκε λόγω CNAME"],
  viaCache: ["Served from cache", "Από την προσωρινή μνήμη"],
  viaStale: ["Served from cache, refreshing", "Από την προσωρινή μνήμη, ανανεώνεται"],
  viaCustom: ["Blocked by a custom rule", "Αποκλείστηκε από προσαρμοσμένο κανόνα"],
  viaAllow: ["Allowed by a custom rule", "Επιτράπηκε από προσαρμοσμένο κανόνα"],
  viaNone: ["Allowed", "Επιτράπηκε"],
  viaOff: ["Protection off", "Προστασία ανενεργή"],

  protectionTitle: ["Protection", "Προστασία"],
  noSources: ["No blocklist is set, so only your custom rules apply.", "Δεν έχει οριστεί λίστα αποκλεισμού, οπότε ισχύουν μόνο οι προσαρμοσμένοι κανόνες."],
  sourceUrl: ["https://… blocklist URL", "https://… URL λίστας αποκλεισμού"],
  sourceName: ["Name (optional)", "Όνομα (προαιρετικό)"],
  addSource: ["Add blocklist", "Προσθήκη λίστας αποκλεισμού"],
  sourcePending: ["Applies on the next update", "Θα ισχύσει στην επόμενη ενημέρωση"],
  sourceBuilding: ["Updating now", "Ενημερώνεται τώρα"],
  invalidUrl: ["That is not an https URL.", "Δεν είναι https URL."],
  removeSource: ["Remove blocklist", "Αφαίρεση λίστας αποκλεισμού"],
  removeSourceBody: ["Its domains stop being blocked after the next update.", "Τα domains της παύουν να αποκλείονται μετά την επόμενη ενημέρωση."],
  sourcesTitle: ["Blocklists", "Λίστες αποκλεισμού"],
  sourceDomains: ["{count} domains", "{count} domains"],
  sourceVersion: ["version {version}", "έκδοση {version}"],
  myRules: ["Custom rules", "Προσαρμοσμένοι κανόνες"],
  noRules: ["No rules yet.", "Κανένας κανόνας ακόμα."],
  hostPlaceholder: ["domain.com", "domain.com"],
  invalidHost: ["That is not a valid domain.", "Δεν είναι έγκυρο domain."],

  settingsTitle: ["Settings", "Ρυθμίσεις"],
  appearance: ["Appearance", "Εμφάνιση"],
  logging: ["Log DNS queries", "Καταγραφή ερωτημάτων DNS"],
  loggingNote: ["Kept for 24 hours, then deleted automatically.", "Κρατιούνται για 24 ώρες και μετά σβήνονται αυτόματα."],
  devicesTitle: ["Devices", "Συσκευές"],
  deviceName: ["Device name", "Όνομα συσκευής"],
  addDevice: ["Add device", "Προσθήκη συσκευής"],
  noDevices: ["No devices yet. Each device gets its own DNS address.", "Καμία συσκευή ακόμα. Κάθε συσκευή παίρνει τη δική της διεύθυνση DNS."],
  revealAddress: ["Show", "Προβολή"],
  hideAddress: ["Hide", "Απόκρυψη"],
  copyUrl: ["Copy", "Αντιγραφή"],
  appleProfile: ["Apple profile", "Προφίλ Apple"],
  copied: ["Copied", "Αντιγράφηκε"],
  renameDevice: ["Rename device", "Μετονομασία συσκευής"],
  save: ["Save", "Αποθήκευση"],
  removeDevice: ["Remove device", "Αφαίρεση συσκευής"],
  removeDeviceBody: [
    "\"{name}\" stops resolving through this app.",
    "Το «{name}» σταματά να περνά από αυτή την εφαρμογή."
  ],
  neverSeen: ["Never used", "Δεν χρησιμοποιήθηκε ποτέ"],
  lastSeen: ["Last query {when}", "Τελευταίο ερώτημα {when}"],
  theme: ["Theme", "Θέμα"],
  themeSystem: ["System", "Σύστημα"],
  themeLight: ["Light", "Φωτεινό"],
  themeDark: ["Dark", "Σκούρο"],
  themeBlack: ["Black", "Μαύρο"],
  languageLabel: ["Language", "Γλώσσα"],
  saved: ["Saved", "Αποθηκεύτηκε"],
  remove: ["Remove", "Αφαίρεση"],
  clearSearch: ["Clear search", "Καθαρισμός αναζήτησης"],
  cancel: ["Cancel", "Άκυρο"],
  requestFailed: ["Something went wrong.", "Κάτι πήγε στραβά."],
  justNow: ["just now", "μόλις τώρα"]
};

export const i18nEvents = new EventTarget();

function detect() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (LANGUAGES.includes(stored)) return stored;
  } catch {}
  return (navigator.language || "en").toLowerCase().startsWith("el") ? "el" : "en";
}

let current = detect();
let index = LANGUAGES.indexOf(current);

export const language = () => current;
export const languages = () => [...LANGUAGES];
export const locale = () => (current === "el" ? "el-GR" : "en-GB");

export function setLanguage(next) {
  if (!LANGUAGES.includes(next) || next === current) return;
  current = next;
  index = LANGUAGES.indexOf(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {}
  document.documentElement.lang = next;
  i18nEvents.dispatchEvent(new CustomEvent("changed"));
}

export function applyLanguage() {
  document.documentElement.lang = current;
}

export function t(key, params) {
  const entry = STRINGS[key];
  if (!entry) return key;
  const value = entry[index] || entry[0];
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])));
}

export function relativeTime(value) {
  if (!value) return t("neverSeen");
  const elapsed = Date.now() - value;
  if (elapsed < 60000) return t("justNow");
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: "always" });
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
    ? new Intl.RelativeTimeFormat(locale(), { numeric: "auto" }).format(-1, "day")
    : new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short" }).format(value);
  return label.charAt(0).toLocaleUpperCase(locale()) + label.slice(1);
}

export function sourceLabel(source) {
  const map = { list: "viaList", custom: "viaCustom", allow: "viaAllow", none: "viaNone", off: "viaOff", cname: "viaCname", cache: "viaCache", stale: "viaStale" };
  return map[source] ? t(map[source]) : source;
}
