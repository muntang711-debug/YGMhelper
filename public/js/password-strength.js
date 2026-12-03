// Password strength meter, adapted from "Password strength" by designbookmark.com/motion.
// Four bars fill one after another (each its own spring, started 60ms after the one before) and share
// a colour that walks red, orange, yellow, green. The word under them swaps with a small rise.
// Springs match the original: bars 260/24, word 300/24.
const BAR = [260, 24];
const WORD = [300, 24];
const MIN_LENGTH = 10; // the server's minimum (src/auth.js)
const WORDS = ["너무 짧아요", "약해요", "보통이에요", "좋아요", "아주 좋아요"];
// Bars use the vivid colours; the word uses darker shades so it stays readable as text.
const BAR_COLORS = ["var(--strength-1)", "var(--strength-2)", "var(--strength-3)", "var(--strength-4)"];
const WORD_COLORS = ["var(--danger-text)", "var(--warning-text)", "var(--strength-3-text)", "var(--success-text)"];

const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
const makeSpring = (x, [k, c]) => ({x, v: 0, t: x, k, c: reduce ? 2 * Math.sqrt(k) : c});
const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function rate(password) {
  const length = Array.from(password).length;
  if (length < MIN_LENGTH) return 0;
  // 10+ characters: 1 bar. Letters and digits mixed: +1. A symbol or mixed case: +1. 14+ characters: +1.
  // A symbol is anything that is not a letter (in any script, so Korean counts as letters) or a digit.
  let score = 1;
  if (/\p{L}/u.test(password) && /\p{N}/u.test(password)) score++;
  if (/[^\p{L}\p{N}]/u.test(password) || (/[a-z]/.test(password) && /[A-Z]/.test(password))) score++;
  if (length >= 14) score++;
  return Math.min(score, 4);
}

export function mountPasswordStrength(input) {
  const wrap = input.closest(".auth-field");
  if (!wrap || wrap.nextElementSibling?.classList.contains("strength")) return;
  const meter = document.createElement("div");
  meter.className = "strength";
  meter.innerHTML = '<div class="strength-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
    + '<div class="strength-foot"><span class="strength-word" aria-live="polite"></span><span class="strength-rules">숫자·기호를 섞고 14자 이상이면 좋아요</span></div>';
  // Replace the plain hint under the field; the rule line now lives in the meter.
  const note = wrap.nextElementSibling?.classList.contains("field-note") ? wrap.nextElementSibling : null;
  (note || wrap).after(meter);
  if (note) note.hidden = true;
  const word = meter.querySelector(".strength-word");
  input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), "strength-word"].filter(Boolean).join(" "));
  word.id = "strength-word";

  const bars = [...meter.querySelectorAll(".strength-bars i")].map(i => { const b = document.createElement("b"); i.append(b); return {b, s: makeSpring(0, BAR)}; });
  const wordSpring = makeSpring(1, WORD);
  let score = -1, frame = 0, last = 0, value = null;

  function update() {
    if (input.value === value) return;
    value = input.value;
    const next = value ? rate(value) : 0;
    word.textContent = value ? WORDS[next] : "";
    if (next === score) return;
    score = next;
    bars.forEach((bar, i) => setTimeout(() => { bar.s.t = i < score ? 1 : 0; wake(); }, i * 60));
    wordSpring.x = 0; wordSpring.t = 1;
    wake();
  }

  function render() {
    const index = clamp(score - 1, 0, 3);
    bars.forEach(bar => { bar.b.style.width = `${(clamp(bar.s.x, 0, 1.05) * 100).toFixed(2)}%`; bar.b.style.background = BAR_COLORS[index]; });
    word.style.color = score > 0 ? WORD_COLORS[index] : "var(--text-soft)";
    word.style.opacity = clamp(wordSpring.x, 0, 1).toFixed(3);
    word.style.transform = `translateY(${((1 - clamp(wordSpring.x, 0, 1)) * 6).toFixed(2)}px)`;
  }

  const settled = s => Math.abs(s.x - s.t) < 0.001 && Math.abs(s.v) < 0.001;
  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    update();
    for (let i = 0; i < 4; i++) { bars.forEach(bar => step(bar.s, dt / 4)); step(wordSpring, dt / 4); }
    render();
    const moving = bars.some(bar => !settled(bar.s)) || !settled(wordSpring);
    frame = moving ? requestAnimationFrame(tick) : 0;
  }
  function wake() { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } }

  input.addEventListener("input", () => { update(); wake(); });
  // Programmatic resets (form.reset()) do not fire "input".
  input.form?.addEventListener("reset", () => setTimeout(() => { update(); wake(); }));
  update();
  render();
}
