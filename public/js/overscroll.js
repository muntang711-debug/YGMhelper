// Our own elastic overscroll: past the top or bottom of the page, the content stretches with rising resistance
// and eases back without bouncing. Touch, trackpad and mouse wheel all run the same spring, so phones, the
// installed app and PCs feel the same. The browser's own bounce, glow and pull-to-refresh are turned off, and
// pulling far enough down with a finger refreshes instead.
const root = document.documentElement;
root.style.overscrollBehaviorY = "none";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const OMEGA = 14; // Critically damped spring: back to rest in about half a second, never past it.
const WHEEL_PUSH = 28; // Wheel pixels to pull speed (px/s).
const ARM = 72; // Stretch (px) a finger must pull at the top to refresh on release.
const HOLD = 52; // Stretch (px) kept open while refreshing.

let pull = 0; // Finger distance past the edge: positive at the top, negative at the bottom.
let speed = 0; // px/s, only while the spring runs.
let held = false; // A finger holds the stretch.
let frame = 0;
let last = 0;
let targets = [];
let side = 0; // Edge the current pieces were picked for.
let anchor = 0; // Pull the spring settles at: 0, or the refresh gap while refreshing.
let refreshing = false;
let mark = null;
let touched = false; // The current stretch came from a finger that may refresh, so the refresh mark may show.

const maxScroll = () => root.scrollHeight - innerHeight;
const atTop = () => scrollY <= 0;
const atBottom = () => scrollY >= maxScroll() - 1;
// iOS-style rubber band: the further you pull, the less the page follows.
const stretch = p => Math.sign(p) * (1 - 1 / (Math.abs(p) * .55 / innerHeight + 1)) * innerHeight;
const unstretch = s => (1 / (1 - s / innerHeight) - 1) * innerHeight / .55;
const blocked = () => calm.matches || document.body.classList.contains("modal-open") || (visualViewport?.scale || 1) > 1.01;

// Fixed layers (the bottom bar, dialogs) must stay put, and a moved ancestor would carry them along,
// so the page moves as the largest pieces that hold no fixed element. At the bottom edge a header stuck to the
// top stays put too, as it would if the page really scrolled further.
function pieces(parent, fixed) {
  return [...parent.children].flatMap(el => {
    // Also leaves out things parked above the page on purpose, such as the skip link.
    if (fixed.has(el) || el.matches("script, style, link") || el.getBoundingClientRect().bottom + scrollY <= 0) return [];
    for (const f of fixed) if (el.contains(f)) return pieces(el, fixed);
    return [el];
  });
}
function still(el) {
  const style = getComputedStyle(el);
  if (style.position === "fixed") return true;
  return side < 0 && style.position === "sticky" && scrollY > 0 && Math.abs(el.getBoundingClientRect().top - parseFloat(style.top)) < 1;
}
function grab() {
  targets = pieces(document.body, new Set([...document.body.querySelectorAll("*")].filter(still)));
  for (const el of targets) el.style.willChange = "translate";
}
function paint() {
  const y = stretch(pull);
  for (const el of targets) el.style.translate = `0 ${y.toFixed(2)}px`;
  if (y > 0 && touched) drawMark(y);
  else if (mark) mark.style.opacity = "0";
}

// Pull-to-refresh mark: the site's refresh arrow, sitting in the middle of the gap. It turns as the finger
// pulls, goes from grey to blue once letting go will refresh, and spins while the data reloads.
function drawMark(y) {
  if (!mark) {
    mark = document.createElement("div");
    mark.setAttribute("aria-hidden", "true");
    mark.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5"/></svg>';
    mark.style.cssText = "position:fixed;top:0;left:50%;z-index:140;width:22px;height:22px;margin-left:-11px;pointer-events:none;transition:color 150ms ease-out";
    document.body.append(mark);
  }
  const progress = Math.min(1, y / ARM);
  mark.style.opacity = String(Math.max(0, (progress - .35) / .65));
  mark.style.transform = `translateY(${(y / 2 - 11).toFixed(2)}px)`;
  mark.firstChild.style.transform = refreshing ? "" : `rotate(${Math.round(progress * 300)}deg)`;
  mark.firstChild.style.animation = refreshing ? "refresh-spin .8s linear infinite" : "";
  mark.style.color = refreshing || progress === 1 ? "var(--accent)" : "var(--text-tertiary)";
}

// The home page reloads just its meal and timetable (app.js answers the event); other pages reload whole.
async function refresh() {
  refreshing = true;
  anchor = unstretch(HOLD);
  const event = new CustomEvent("ygm:pull-refresh", {cancelable: true, detail: {done: null}});
  const shown = new Promise(resolve => setTimeout(resolve, 600)); // Long enough to see that it happened.
  if (dispatchEvent(event)) return location.reload();
  try { await event.detail.done; } catch {}
  await shown;
  refreshing = false;
  anchor = 0;
  run();
}
function drop() {
  for (const el of targets) { el.style.translate = ""; el.style.willChange = ""; }
  targets = [];
}
function rest() {
  pull = speed = frame = side = 0;
  touched = false;
  if (mark) mark.style.opacity = "0";
  drop();
}

function step(now) {
  // The first frame's time can sit just before the moment it was asked for.
  const dt = Math.min(.032, Math.max(.004, (now - last) / 1000));
  last = now;
  if (!held) {
    // While refreshing the gap stays open, unless the page has been scrolled away from the top meanwhile.
    const goal = refreshing && scrollY <= 0 ? anchor : 0;
    speed += (-OMEGA * OMEGA * (pull - goal) - 2 * OMEGA * speed) * dt;
    const next = pull + speed * dt;
    // The stretch never crosses over to the other edge.
    if (pull && Math.sign(next) !== Math.sign(pull)) pull = speed = 0;
    else pull = next;
    if (!goal && Math.abs(stretch(pull)) < .5 && Math.abs(speed) < 20) return rest();
  }
  paint();
  frame = requestAnimationFrame(step);
}
function run() {
  if (Math.sign(pull) !== side) { drop(); side = Math.sign(pull); grab(); }
  if (!frame) { last = performance.now(); frame = requestAnimationFrame(step); }
}

// A scroll area inside the page (allergy list, wide tables, menus) keeps the gesture while it can still move.
function innerScroller(el, dy) {
  for (; el && el !== document.body && el !== root; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.touchAction === "none") return true;
    if (!/auto|scroll/.test(style.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
    if (dy > 0 ? el.scrollTop > 0 : el.scrollTop < el.scrollHeight - el.clientHeight - 1) return true;
  }
  return false;
}

// Touch: the stretch follows the finger directly. Only a touch that starts with the page already resting at the top
// can refresh, as in native apps: a swipe that scrolls up into the top, or catches a fling's bounce, just stretches.
let touch = null;
let flung = 0;
addEventListener("touchstart", event => {
  touch = event.touches.length === 1 && !blocked()
    ? {x: event.touches[0].clientX, y: event.touches[0].clientY, lastY: event.touches[0].clientY, target: event.target, mode: "", armed: atTop() && (!pull || touched)}
    : null;
  if (touch && pull) { held = true; speed = 0; } // Catching a stretch that is easing back.
}, {passive: true});
addEventListener("touchmove", event => {
  if (!touch || event.touches.length !== 1) return;
  const {clientX: x, clientY: y} = event.touches[0];
  const dy = y - touch.lastY;
  touch.lastY = y;
  if (!touch.mode) {
    const ax = Math.abs(x - touch.x), ay = Math.abs(y - touch.y);
    if (ax < 4 && ay < 4) return;
    touch.mode = ax > ay || innerScroller(touch.target, y - touch.y) ? "skip" : "page";
  }
  if (touch.mode !== "page") return;
  if (!pull && !(dy > 0 && atTop()) && !(dy < 0 && atBottom())) return;
  const next = pull + dy;
  pull = pull && Math.sign(next) !== Math.sign(pull) ? 0 : next;
  held = pull !== 0;
  if (held) { if (touch.armed) touched = true; if (event.cancelable) event.preventDefault(); run(); }
}, {passive: false});
function release() {
  if (touch?.mode === "page") flung = performance.now();
  if (touch?.mode === "page" && touch.armed && !refreshing && stretch(pull) >= ARM) void refresh();
  touch = null;
  held = false;
}
addEventListener("touchend", release, {passive: true});
addEventListener("touchcancel", release, {passive: true});

// A fling that reaches an edge carries its speed into a short stretch, as the native bounce did.
let lastScroll = {y: scrollY, t: 0, v: 0};
addEventListener("scroll", () => {
  const now = performance.now(), y = scrollY, dt = now - lastScroll.t;
  const v = dt > 0 && dt < 100 ? (y - lastScroll.y) / dt * 1000 : 0;
  lastScroll = {y, t: now, v};
  if (touch || pull || blocked() || now - flung > 1500) return;
  if ((y <= 0 && v < -300) || (y >= maxScroll() - 1 && v > 300)) {
    speed = Math.max(-4000, Math.min(4000, -v));
    pull = Math.sign(speed) * .01;
    run();
  }
}, {passive: true});

// Wheel and trackpad: each tick adds speed toward the edge, and the spring pulls back all the time,
// so a steady push holds the stretch and letting go eases it home.
addEventListener("wheel", event => {
  if (event.ctrlKey || blocked() || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const dy = -event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
  if (!dy || innerScroller(event.target, dy)) return;
  if (!pull && !(dy > 0 && atTop()) && !(dy < 0 && atBottom())) return;
  speed += dy * WHEEL_PUSH;
  if (!pull) pull = Math.sign(dy) * .01;
  run();
}, {passive: true});

addEventListener("resize", () => { if (frame) { cancelAnimationFrame(frame); rest(); } });
