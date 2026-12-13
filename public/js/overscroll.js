// Our own elastic overscroll: past the top or bottom of the page, the content stretches with rising resistance
// and eases back without bouncing. Touch, trackpad and mouse wheel all run the same spring, so phones, the
// installed app and PCs feel the same. The browser's own bounce, glow and pull-to-refresh are turned off.
const root = document.documentElement;
root.style.overscrollBehaviorY = "none";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const OMEGA = 14; // Critically damped spring: back to rest in about half a second, never past it.
const WHEEL_PUSH = 28; // Wheel pixels to pull speed (px/s).

let pull = 0; // Finger distance past the edge: positive at the top, negative at the bottom.
let speed = 0; // px/s, only while the spring runs.
let held = false; // A finger holds the stretch.
let frame = 0;
let last = 0;
let targets = [];
let side = 0; // Edge the current pieces were picked for.

const maxScroll = () => root.scrollHeight - innerHeight;
const atTop = () => scrollY <= 0;
const atBottom = () => scrollY >= maxScroll() - 1;
// iOS-style rubber band: the further you pull, the less the page follows.
const stretch = p => Math.sign(p) * (1 - 1 / (Math.abs(p) * .55 / innerHeight + 1)) * innerHeight;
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
}
function drop() {
  for (const el of targets) { el.style.translate = ""; el.style.willChange = ""; }
  targets = [];
}
function rest() {
  pull = speed = frame = side = 0;
  drop();
}

function step(now) {
  // The first frame's time can sit just before the moment it was asked for.
  const dt = Math.min(.032, Math.max(.004, (now - last) / 1000));
  last = now;
  if (!held) {
    speed += (-OMEGA * OMEGA * pull - 2 * OMEGA * speed) * dt;
    const next = pull + speed * dt;
    // The stretch never crosses over to the other edge.
    if (pull && Math.sign(next) !== Math.sign(pull)) pull = speed = 0;
    else pull = next;
    if (Math.abs(stretch(pull)) < .5 && Math.abs(speed) < 20) return rest();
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

// Touch: the stretch follows the finger directly.
let touch = null;
let flung = 0;
addEventListener("touchstart", event => {
  touch = event.touches.length === 1 && !blocked()
    ? {x: event.touches[0].clientX, y: event.touches[0].clientY, lastY: event.touches[0].clientY, target: event.target, mode: ""}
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
  if (held) { if (event.cancelable) event.preventDefault(); run(); }
}, {passive: false});
function release() {
  if (touch?.mode === "page") flung = performance.now();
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
