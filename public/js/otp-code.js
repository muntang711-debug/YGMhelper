// Six-box code input, adapted from "OTP Code" by designbookmark.com/motion.
// A hidden input takes the keystrokes and the boxes show them. Each digit drops in with a small bounce,
// the active box lights up, and a confirmed code pulls the boxes together into one green pill.
// Spring values match the original component: digit drop 520/16, digit fade 400/28, active box 300/26,
// boxes merging 260/24, green fill 220/28.
const DROP = [520, 16];
const FADE = [400, 28];
const ACTIVE = [300, 26];
const MERGE = [260, 24];
const FILL = [220, 28];
const GAP = 8;
const RADIUS = 14;
const SUBSTEPS = 4;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function mountOtpCode(root, {length = 6, onComplete} = {}) {
  const boxes = root.querySelector(".otp-boxes");
  const input = root.querySelector("input");
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  // Reduced motion: critically damped springs, so nothing bounces or overshoots.
  const spring = (x, [k, c]) => ({x, v: 0, t: x, k, c: reduce ? 2 * Math.sqrt(k) : c});
  const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };

  const cells = Array.from({length}, () => {
    const el = document.createElement("div");
    el.className = "otp-box";
    el.setAttribute("aria-hidden", "true");
    const digit = document.createElement("i");
    const caret = document.createElement("span");
    caret.className = "otp-caret";
    el.append(digit, caret);
    boxes.insertBefore(el, input);
    return {el, digit, caret, y: spring(0, DROP), o: spring(0, FADE), a: spring(0, ACTIVE)};
  });
  const ok = document.createElement("div");
  ok.className = "otp-ok";
  ok.setAttribute("aria-hidden", "true");
  ok.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span></span>';
  boxes.append(ok);

  const merge = spring(0, MERGE), fill = spring(0, FILL);
  let value = "", merged = false, locked = false, clock = 0, last = performance.now(), frame = 0;
  const timers = new Set();
  const later = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };

  function set(next) {
    next = String(next).replace(/\D/g, "").slice(0, length);
    cells.forEach((cell, i) => {
      const c = next[i] || "";
      if (c && cell.digit.textContent !== c) { cell.digit.textContent = c; cell.y.x = -14; cell.y.v = 0; cell.o.x = 0; cell.o.t = 1; }
      if (!c) { cell.digit.textContent = ""; cell.o.t = 0; }
    });
    value = next;
    if (input.value !== next) input.value = next;
    if (next.length === length && !locked) onComplete?.(next);
  }

  input.addEventListener("input", () => { if (!locked) set(input.value); else input.value = value; });
  // Codes copied from an email often carry tabs or spaces between digits; keep only the digits.
  // (No maxlength on the input for the same reason: it would cut "4\t8\t2\t9\t1\t6" after "4\t8\t2".)
  input.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text") || "";
    event.preventDefault();
    if (!locked) set(text);
  });

  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    clock += dt;
    const focused = document.activeElement === input;
    for (let s = 0; s < SUBSTEPS; s++) {
      cells.forEach((cell, i) => {
        cell.a.t = focused && !merged && !locked && i === Math.min(value.length, length - 1) ? 1 : 0;
        step(cell.y, dt / SUBSTEPS); step(cell.o, dt / SUBSTEPS); step(cell.a, dt / SUBSTEPS);
      });
      step(merge, dt / SUBSTEPS); step(fill, dt / SUBSTEPS);
    }
    render();
    frame = root.isConnected ? requestAnimationFrame(tick) : 0;
  }

  function render() {
    const width = root.clientWidth;
    const box = Math.min(52, (width - GAP * (length - 1)) / length);
    const m = clamp(merge.x, 0, 1);
    const gap = GAP * (1 - m);
    const total = box * length + gap * (length - 1);
    const left = (width - total) / 2;
    const g = clamp(fill.x, 0, 1);
    cells.forEach((cell, i) => {
      cell.el.style.left = `${(left + i * (box + gap)).toFixed(2)}px`;
      cell.el.style.width = `${(box + (i < length - 1 ? GAP * m + 1 : 0)).toFixed(2)}px`;
      // Inner corners square off as the boxes join; outer corners stay round.
      const r = RADIUS * (1 - m);
      cell.el.style.borderRadius = i === 0 ? `${RADIUS}px ${r}px ${r}px ${RADIUS}px` : i === length - 1 ? `${r}px ${RADIUS}px ${RADIUS}px ${r}px` : `${r}px`;
      const a = clamp(cell.a.x, 0, 1);
      cell.el.style.setProperty("--otp-active", a.toFixed(3));
      cell.el.style.setProperty("--otp-fill", g.toFixed(3));
      cell.digit.style.opacity = (clamp(cell.o.x, 0, 1) * (1 - g)).toFixed(3);
      cell.digit.style.transform = `translateY(${cell.y.x.toFixed(2)}px)`;
      cell.caret.style.opacity = a > 0.5 && !value[i] && (clock * 1.8) % 2 < 1.2 ? 1 : 0;
    });
    ok.style.opacity = clamp(fill.x * 1.6 - 0.5, 0, 1).toFixed(3);
    ok.style.transform = `translateY(${((1 - g) * 8).toFixed(2)}px)`;
  }

  frame = requestAnimationFrame(tick);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
    else if (!frame && root.isConnected) { last = performance.now(); frame = requestAnimationFrame(tick); }
  });
  root.addEventListener("click", () => { if (!locked) input.focus(); });

  return {
    get value() { return value; },
    focus() { input.focus(); },
    /** Code confirmed by the server: close the gaps, then turn green with the given label. */
    success(label) {
      locked = true;
      merged = true;
      input.readOnly = true;
      ok.querySelector("span").textContent = label;
      later(120, () => { merge.t = 1; });
      later(420, () => { fill.t = 1; });
    },
    /** Wrong code: shake, then clear for another try. */
    error() {
      locked = true;
      root.classList.remove("is-error");
      void root.offsetWidth;
      root.classList.add("is-error");
      later(520, () => { root.classList.remove("is-error"); locked = false; set(""); input.focus(); });
    },
    /** Back to six empty boxes, e.g. after a new code was sent. */
    reset() {
      timers.forEach(clearTimeout); timers.clear();
      locked = false; merged = false; input.readOnly = false;
      merge.t = 0; fill.t = 0;
      set("");
    },
    disable(disabled) { locked = disabled; input.disabled = disabled; root.classList.toggle("is-disabled", disabled); },
  };
}
