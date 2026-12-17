const DAY_MS = 86_400_000;

// Classes per grade at the school. The account page offers these and the server accepts only these.
export const CLASS_COUNTS = {1: 6, 2: 8, 3: 7};

export function civilDate(year, month, day = 1) {
  return new Date(Date.UTC(year, month, day));
}

// Civil dates are represented at UTC midnight. Only this boundary reads the clock.
// Korea keeps UTC+9 all year (no daylight saving since 1988), so plain arithmetic is exact and far
// cheaper than building an Intl formatter on every call.
export function kstToday(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600000);
  return civilDate(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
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

function switchTheme(event) {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  themeStorage.setItem(THEME_KEY, next);
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return applyTheme(next);
  // The circle starts where the pointer landed (the button centre for the keyboard). Phone browsers paint
  // under the address bar, so the radius is taken from the taller of the viewport and the screen.
  const box = event.currentTarget.getBoundingClientRect();
  const x = event.detail > 0 ? event.clientX : box.left + box.width / 2;
  const y = event.detail > 0 ? event.clientY : box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, Math.max(innerHeight, screen.height) - y));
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
  document.querySelector("#theme-toggle")?.addEventListener("click", switchTheme);
  darkMedia.addEventListener?.("change", () => {
    if (!themeStorage.getItem(THEME_KEY)) applyTheme(darkMedia.matches ? "dark" : "light");
  });
}

// Touch screens get a short press instead of a hover: the control shrinks a little and dims as the finger
// lands, then eases back. Mouse and pen keep the hover and :active styles in the CSS. Controls with their own
// press motion (bottom bar springs, hold-to-delete, drag handles) are left alone.
const PRESSABLE = 'button, a[href], [role="button"], label';
const OWN_MOTION = ".bottom-bar-tab, .hold-button, .grade-grip";
export function setupPressFeedback() {
  document.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch") return;
    const el = event.target.closest(PRESSABLE);
    if (!el || el.matches(`:disabled, [aria-disabled="true"], ${OWN_MOTION}`)) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scale = still ? 1 : el.offsetWidth > 240 ? .98 : .95;
    const look = getComputedStyle(el);
    const tone = getComputedStyle(document.documentElement).getPropertyValue("--press-brightness").trim() || "1";
    const from = {scale: 1, filter: "brightness(1)"};
    const to = {scale, filter: `brightness(${tone})`};
    // A bare icon or text button has no fill to dim, so it gets a soft one while pressed.
    if (look.display !== "inline" && look.backgroundColor === "rgba(0, 0, 0, 0)") {
      from.backgroundColor = "rgba(0, 0, 0, 0)";
      to.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue("--grey-200").trim();
    }
    const press = el.animate([from, to], {duration: 80, easing: "ease-out", fill: "forwards"});
    const release = () => {
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
      press.updatePlaybackRate(.45);
      press.reverse();
      press.finished.then(() => press.cancel(), () => {});
    };
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
  }, {passive: true});
}
