// Springy text fields, adapted from "Springy Input" by designbookmark.com/motion.
// The real <input> keeps typing, selection, paste, autofill and accessibility; only its text is made
// transparent. A mirror layer draws one span per character: new characters land with a bounce, deleted
// ones float away, and a custom caret springs between positions and stretches with its speed.
// Password fields show a bouncing dot per character instead of the character.
// Springs match the original: caret 700/32 (--input-caret), error shake 700/10.
const CARET = [700, 32];
const SHAKE = [700, 10];
const DOT = "•";

const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
const makeSpring = (x, [k, c]) => ({x, v: 0, t: x, k, c: reduce ? 2 * Math.sqrt(k) : c});
const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };

const fields = new Set();
let frame = 0, last = 0;

function loop(now) {
  const dt = Math.min((now - last) / 1000, 1 / 30);
  last = now;
  fields.forEach(field => field.tick(dt, now));
  frame = fields.size && !document.hidden ? requestAnimationFrame(loop) : 0;
}
function wake() {
  if (!frame && fields.size && !document.hidden) { last = performance.now(); frame = requestAnimationFrame(loop); }
}
globalThis.document?.addEventListener("visibilitychange", wake);

export function mountSpringyInput(input) {
  const wrap = input.closest(".auth-field");
  if (!wrap || wrap.classList.contains("is-springy")) return;
  const layer = document.createElement("div");
  layer.className = "springy-layer";
  layer.setAttribute("aria-hidden", "true");
  const text = document.createElement("div");
  text.className = "springy-text";
  const caret = document.createElement("span");
  caret.className = "springy-caret";
  layer.append(text, caret);
  input.after(layer);
  wrap.classList.add("is-springy");

  const caretX = makeSpring(0, CARET), shake = makeSpring(0, SHAKE);
  let spans = [], prev = "", masked = input.type === "password", scroll = 0, lastMove = 0, focused = false, composing = false;
  const glyph = ch => masked ? DOT : ch;

  function rebuild() {
    // Instant redraw, e.g. after the show/hide password toggle.
    text.replaceChildren(...[...input.value].map(ch => { const s = document.createElement("span"); s.className = "ch"; s.textContent = glyph(ch); return s; }));
    spans = [...text.children];
    prev = input.value;
  }

  function sync(animate = true) {
    const next = input.value;
    if (next === prev) return;
    let a = 0;
    while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
    let b = 0;
    while (b < prev.length - a && b < next.length - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++;
    // While a Korean syllable is being composed, swap characters in place; it lands when it is done.
    const quiet = !animate || composing;
    spans.splice(a, prev.length - a - b).forEach(span => {
      if (quiet) { span.remove(); return; }
      const left = span.offsetLeft;
      span.classList.remove("in", "nope");
      span.style.left = `${left}px`;
      span.classList.add("out");
      setTimeout(() => span.remove(), 360);
    });
    const ref = spans[a] || null;
    const fresh = [...next.slice(a, next.length - b)].map((ch, i) => {
      const span = document.createElement("span");
      span.className = quiet ? "ch" : "ch in";
      span.textContent = glyph(ch);
      span.style.setProperty("--d", `${Math.min(i, 30) * 18}ms`);
      text.insertBefore(span, ref);
      return span;
    });
    spans.splice(a, 0, ...fresh);
    prev = next;
    lastMove = performance.now();
    wake();
  }

  function caretTarget() {
    const i = input.selectionEnd ?? spans.length;
    if (!spans.length) return 0;
    if (i < spans.length) return spans[i].offsetLeft;
    const lastSpan = spans[spans.length - 1];
    return lastSpan.offsetLeft + lastSpan.offsetWidth;
  }

  input.addEventListener("input", event => { composing = !!event.isComposing; sync(); });
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => {
    composing = false;
    const span = spans[(input.selectionEnd ?? spans.length) - 1];
    if (span) { span.classList.remove("in"); void span.offsetWidth; span.style.setProperty("--d", "0ms"); span.classList.add("in"); }
  });
  input.addEventListener("focus", () => { focused = true; wake(); });
  input.addEventListener("blur", () => { focused = false; });
  ["keydown", "keyup", "click", "select"].forEach(type => input.addEventListener(type, () => { lastMove = performance.now(); wake(); }));

  // The show/hide toggle swaps the input type: redraw as dots or letters without animating.
  new MutationObserver(() => { const now = input.type === "password"; if (now !== masked) { masked = now; rebuild(); } })
    .observe(input, {attributes: true, attributeFilter: ["type"]});
  // A validation error (auth.js marks the field invalid) makes the letters shake in a wave.
  new MutationObserver(() => {
    if (!wrap.classList.contains("is-invalid")) return;
    spans.forEach((span, i) => { span.classList.remove("in", "nope"); void span.offsetWidth; span.style.setProperty("--d", `${i * 14}ms`); span.classList.add("nope"); });
    shake.v += 420;
    wake();
  }).observe(wrap, {attributes: true, attributeFilter: ["class"]});

  const field = {
    tick(dt, now) {
      // Values set by script or autofill do not fire "input"; catch them here without a bounce.
      if (input.value !== prev && !composing) sync(false);
      caretX.t = caretTarget();
      for (let i = 0; i < 4; i++) { step(caretX, dt / 4); step(shake, dt / 4); }
      const box = layer.clientWidth;
      const want = Math.max(0, caretX.t - box + 6);
      scroll += (want - scroll) * 0.25;
      if (Math.abs(want - scroll) < 0.3) scroll = want;
      text.style.transform = `translateX(${(-scroll + shake.x).toFixed(2)}px)`;
      if (input.scrollLeft !== Math.round(scroll)) input.scrollLeft = scroll;
      const speed = Math.abs(caretX.v);
      const stretch = Math.min(speed / 80, 7);
      caret.style.width = `${2 + stretch}px`;
      caret.style.transform = `translateX(${(caretX.x - scroll - (caretX.v > 0 ? stretch : 0) + shake.x).toFixed(2)}px)`;
      const idle = now - lastMove > 550 && speed < 5;
      const selecting = input.selectionStart !== input.selectionEnd;
      caret.style.opacity = focused && !selecting ? (idle ? (Math.floor((now - lastMove) / 500) % 2 ? 0 : 1) : 1) : 0;
    }
  };
  fields.add(field);
  rebuild();
  wake();
}
