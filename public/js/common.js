const DAY_MS = 86_400_000;

// Classes per grade at the school. The account page offers these and the server accepts only these.
export const CLASS_COUNTS = {1: 6, 2: 8, 3: 7};

export function civilDate(year, month, day = 1) {
  return new Date(Date.UTC(year, month, day));
}

// Civil dates are represented at UTC midnight. Only this boundary reads the clock.
export function kstToday(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(now).filter(p => p.type !== "literal").map(p => [p.type, p.value]));
  return civilDate(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
}

export function dateParam(date) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  return year >= 1900 && year <= 2199 && month >= 1 && month <= 12 && day >= 1 &&
    dateParam(civilDate(year, month - 1, day)) === value;
}

// Comcigan treats the coming week as "this week" from Saturday, so on weekends the site does too:
// Saturday and Sunday count from the next Monday. Weekdays count from this week's Monday.
export function baseMonday(today = kstToday()) {
  const weekday = today.getUTCDay();
  const offset = weekday === 6 ? 2 : weekday === 0 ? 1 : 1 - weekday;
  return new Date(today.getTime() + offset * DAY_MS);
}

// A weekend date shows the timetable of the week after it, matching Comcigan; weekdays show their own week.
export function timetableDate(date) {
  const weekday = date.getUTCDay();
  return weekday === 0 || weekday === 6 ? baseMonday(date) : date;
}

// Today is always selectable, weekends included; the range then runs to the Sunday after next week.
export function selectableRange(today = kstToday()) {
  const monday = baseMonday(today);
  const weekday = today.getUTCDay();
  return {minDate: weekday === 0 || weekday === 6 ? today : monday, maxDate: new Date(monday.getTime() + 13 * DAY_MS)};
}

export function parseMealText(text) {
  const raw = String(text);
  const match = raw.match(/\s*(?:\((\d{1,2}(?:\s*\.\s*\d{1,2})*\.?)[ ]*\)|\[(\d{1,2}(?:\s*\.\s*\d{1,2})*\.?)[ ]*\])\s*$/u);
  if (!match) return {label: raw.trim(), allergens: []};
  const numbers = (match[1] || match[2]).replace(/\.$/, "").split(".").map(n => Number(n.trim()));
  if (numbers.some(n => !Number.isInteger(n) || n < 1 || n > 19)) return {label: raw.trim(), allergens: []};
  return {label: raw.slice(0, match.index).trim(), allergens: [...new Set(numbers)].sort((a, b) => a - b)};
}

export function createSafeStorage(getStorage) {
  const memory = new Map();
  return {
    getItem(key) {
      if (memory.has(key)) return memory.get(key);
      try { return getStorage().getItem(key); } catch { return null; }
    },
    setItem(key, value) {
      memory.set(key, String(value));
      try { getStorage().setItem(key, String(value)); } catch { /* Keep the session usable. */ }
    }
  };
}

export function createRequestTracker() {
  const channels = new Map();
  return {
    begin(channel, key, ttl = 0, force = false) {
      const previous = channels.get(channel);
      if (!force && previous?.key === key && (previous.pending || Date.now() - previous.loadedAt < ttl)) return null;
      previous?.controller.abort();
      const entry = {key, pending: true, loadedAt: 0, controller: new AbortController()};
      channels.set(channel, entry);
      return {
        signal: entry.controller.signal,
        current: () => channels.get(channel) === entry && !entry.controller.signal.aborted,
        finish(success = false) {
          entry.pending = false;
          if (success) entry.loadedAt = Date.now();
        }
      };
    },
    cancel(channel) { channels.get(channel)?.controller.abort(); channels.delete(channel); }
  };
}

// Theme: the saved choice wins, otherwise the device setting. Pressing the theme button switches in place;
// where the browser can, the new theme grows as a circle from the button.
const THEME_KEY = "ygmhelper-theme";
const themeStorage = createSafeStorage(() => localStorage);

function applyTheme(theme) {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  // Colour transitions would fade inside the circle, so they stay off for the switch itself.
  root.classList.add("is-theme-switching");
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0f0f0f" : "#f2f4f6");
  document.dispatchEvent(new CustomEvent("ygm:theme", {detail: theme}));
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("is-theme-switching")));
}

function switchTheme(button) {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  themeStorage.setItem(THEME_KEY, next);
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return applyTheme(next);
  const box = button.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = document.startViewTransition(() => applyTheme(next));
  transition.ready.then(() => document.documentElement.animate(
    {clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]},
    {duration: 520, easing: "cubic-bezier(.16, 1, .3, 1)", pseudoElement: "::view-transition-new(root)"}
  )).catch(() => {});
}

export function setupTheme() {
  const darkMedia = matchMedia("(prefers-color-scheme: dark)");
  const saved = themeStorage.getItem(THEME_KEY);
  applyTheme(saved === "light" || saved === "dark" ? saved : darkMedia.matches ? "dark" : "light");
  document.querySelector("#theme-toggle")?.addEventListener("click", event => switchTheme(event.currentTarget));
  darkMedia.addEventListener?.("change", () => {
    if (!themeStorage.getItem(THEME_KEY)) applyTheme(darkMedia.matches ? "dark" : "light");
  });
}
