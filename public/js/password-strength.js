// Password strength meter, adapted from "Password strength" by designbookmark.com/motion.
// Four bars fill one after another (each its own spring, started 60ms after the one before) and share
// a colour that walks red, orange, yellow, green. The rule checklist under them carries the words.
// Springs match the original: bars 260/24.
import { RULES } from "./password-rules.js";

const BAR = [260, 24];
const BAR_COLORS = ["var(--strength-1)", "var(--strength-2)", "var(--strength-3)", "var(--strength-4)"];

const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
const makeSpring = (x, [k, c]) => ({x, v: 0, t: x, k, c: reduce ? 2 * Math.sqrt(k) : c});
const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// One bar per met rule, so the bars and the checklist under them always agree.
export const rate = password => RULES.filter(([, check]) => check(password)).length;

export function mountPasswordStrength(input) {
  const wrap = input.closest(".auth-field");
  if (!wrap || wrap.nextElementSibling?.classList.contains("strength")) return;
  const meter = document.createElement("div");
  meter.className = "strength";
  meter.setAttribute("aria-hidden", "true");
  meter.innerHTML = '<i></i><i></i><i></i><i></i>';
  wrap.after(meter);

  const bars = [...meter.querySelectorAll("i")].map(i => { const b = document.createElement("b"); i.append(b); return {b, s: makeSpring(0, BAR)}; });
  let score = -1, frame = 0, last = 0, value = null;

  function update() {
    if (input.value === value) return;
    value = input.value;
    const next = value ? rate(value) : 0;
    if (next === score) return;
    score = next;
    bars.forEach((bar, i) => setTimeout(() => { bar.s.t = i < score ? 1 : 0; wake(); }, i * 60));
    wake();
  }

  function render() {
    const index = clamp(score - 1, 0, 3);
    bars.forEach(bar => { bar.b.style.width = `${(clamp(bar.s.x, 0, 1.05) * 100).toFixed(2)}%`; bar.b.style.background = BAR_COLORS[index]; });
  }

  const settled = s => Math.abs(s.x - s.t) < 0.001 && Math.abs(s.v) < 0.001;
  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    update();
    for (let i = 0; i < 4; i++) bars.forEach(bar => step(bar.s, dt / 4));
    render();
    const moving = bars.some(bar => !settled(bar.s));
    frame = moving ? requestAnimationFrame(tick) : 0;
  }
  function wake() { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } }

  input.addEventListener("input", () => { update(); wake(); });
  // Programmatic resets (form.reset()) do not fire "input".
  input.form?.addEventListener("reset", () => setTimeout(() => { update(); wake(); }));
  update();
  render();
}
