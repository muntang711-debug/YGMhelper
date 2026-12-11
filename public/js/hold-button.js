// Press-and-hold confirmation, rebuilt from "Hold Button" by Kokonut UI (MIT, kokonutui.com).
// The fill tracks the hold (linear, 1.2s), drains back at a speed that matches how far it got when
// released early (up to 300ms, ease-out), and on completion the button turns solid and a drawn check
// slides in. Only the icon moves: it slips out to the left while holding, and the text stays put and
// cross-fades in place while its width eases to fit. A plain click or Enter never fires it.
const HOLD_MS = 1200;
const DRAIN_MS = 300;
const LABEL_DELAY_MS = 150;
const TEXT_MS = 200;
const HOLD_KEYS = new Set([" ", "Enter"]);
const reduce = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
// cubic-bezier(.23, 1, .32, 1), the original's ease-out, evaluated for the drain.
function easeOut(t) {
  const [x1, y1, x2, y2] = [0.23, 1, 0.32, 1];
  let u = t;
  for (let i = 0; i < 8; i++) {
    const x = 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u ** 2 * x2 + u ** 3 - t;
    const dx = 3 * (1 - u) ** 2 * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u ** 2 * (1 - x2);
    if (Math.abs(dx) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - x / dx));
  }
  return 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u ** 2 * y2 + u ** 3;
}

// Lucide "trash-2", the icon the original uses, and the check it turns into.
const ICONS = '<span class="hold-icon" aria-hidden="true">'
  + '<svg class="hold-trash" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>'
  + '<svg class="hold-check" viewBox="0 0 16 16"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg></span>';

export function mountHoldButton(button, {label, holdingLabel, completeLabel, resetAfter = 1800, onComplete} = {}) {
  button.classList.add("hold-button");
  button.innerHTML = `<span class="hold-fill" aria-hidden="true"></span><span class="hold-label">${ICONS}<span class="hold-words"></span></span><span class="sr-only" aria-live="polite"></span>`;
  const fill = button.querySelector(".hold-fill");
  const words = button.querySelector(".hold-words");
  const live = button.querySelector("[aria-live]");
  let phase = "idle", progress = 0, frame = 0, labelTimer = 0, resetTimer = 0, widthTimer = 0, shown = "";

  // Swaps only the words: the old text fades where it stands, the new one fades in, and the box
  // eases between the two widths so the centred row never jumps.
  function showLabel(key) {
    if (key === shown) return;
    const first = !shown;
    shown = key;
    button.dataset.label = key;
    const next = document.createElement("span");
    next.className = "hold-word";
    next.textContent = key === "complete" ? completeLabel : key === "holding" ? holdingLabel : label;
    if (first || reduce()) { words.replaceChildren(next); return; }
    const from = words.getBoundingClientRect().width;
    words.querySelectorAll(".hold-word:not(.is-leaving)").forEach(old => { old.classList.add("is-leaving"); setTimeout(() => old.remove(), TEXT_MS); });
    next.classList.add("is-entering");
    words.append(next);
    const to = next.getBoundingClientRect().width;
    clearTimeout(widthTimer);
    words.style.width = `${from}px`;
    words.getBoundingClientRect();
    words.style.width = `${to}px`;
    widthTimer = setTimeout(() => { words.style.width = ""; }, TEXT_MS);
    requestAnimationFrame(() => next.classList.remove("is-entering"));
  }
  const render = () => { fill.style.clipPath = `inset(0 ${((1 - progress) * 100).toFixed(2)}% 0 0)`; };

  function animateTo(target, duration, ease, done) {
    cancelAnimationFrame(frame);
    const from = progress, start = performance.now();
    if (duration <= 0) { progress = target; render(); done?.(); return; }
    const tick = now => {
      const t = Math.min(1, (now - start) / duration);
      progress = from + (target - from) * ease(t);
      render();
      if (t < 1) frame = requestAnimationFrame(tick); else { frame = 0; done?.(); }
    };
    frame = requestAnimationFrame(tick);
  }

  function setPhase(next) {
    phase = next;
    button.toggleAttribute("data-complete", next === "complete");
    clearTimeout(labelTimer);
    // The holding label waits a beat so a quick tap does not flicker it.
    if (next === "holding") labelTimer = setTimeout(() => showLabel("holding"), LABEL_DELAY_MS);
    else showLabel(next);
  }

  function start() {
    if (phase !== "idle" || button.disabled) return;
    setPhase("holding");
    // Picks up from wherever a previous drain left the fill.
    animateTo(1, (1 - progress) * HOLD_MS, t => t, () => { if (phase === "holding") complete(); });
  }
  function end() {
    if (phase !== "holding") return;
    setPhase("idle");
    // A near miss visibly unwinds; a short tap barely moves.
    animateTo(0, reduce() ? 0 : progress * DRAIN_MS, easeOut);
  }
  function complete() {
    setPhase("complete");
    button.setAttribute("aria-disabled", "true");
    live.textContent = completeLabel;
    onComplete?.();
    if (resetAfter > 0) resetTimer = setTimeout(reset, resetAfter);
  }
  function reset() {
    clearTimeout(resetTimer);
    cancelAnimationFrame(frame);
    progress = 0; render();
    button.removeAttribute("aria-disabled");
    live.textContent = "";
    setPhase("idle");
  }

  button.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    // Touch pointers are captured implicitly; release so sliding off cancels the hold.
    if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
    start();
  });
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(type => button.addEventListener(type, end));
  button.addEventListener("keydown", event => {
    if (!HOLD_KEYS.has(event.key)) return;
    event.preventDefault(); // stops Enter from submitting and Space from scrolling
    if (!event.repeat) start();
  });
  button.addEventListener("keyup", event => { if (HOLD_KEYS.has(event.key)) end(); });
  // A click (or Enter in a text field, which clicks the default button) must not submit by itself.
  button.addEventListener("click", event => event.preventDefault());
  button.addEventListener("contextmenu", event => event.preventDefault());

  showLabel("idle");
  render();
  return {reset};
}
