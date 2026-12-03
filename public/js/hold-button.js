// Press-and-hold confirmation, rebuilt from "Hold Button" by Kokonut UI (MIT, kokonutui.com).
// The fill tracks the hold (linear, 1.2s), drains back at a speed that matches how far it got when
// released early (up to 300ms, ease-out), and on completion the button turns solid and the label rolls
// to a drawn check. A plain click or Enter never fires it.
const HOLD_MS = 1200;
const DRAIN_MS = 300;
const LABEL_DELAY_MS = 150;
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

// Lucide "trash-2", the icon the original uses.
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
const CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="hold-check" d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>';

export function mountHoldButton(button, {label, holdingLabel, completeLabel, resetAfter = 1800, onComplete} = {}) {
  button.classList.add("hold-button");
  button.innerHTML = `<span class="hold-fill" aria-hidden="true"></span><span class="hold-label"></span><span class="sr-only" aria-live="polite"></span>`;
  const fill = button.querySelector(".hold-fill");
  const labelBox = button.querySelector(".hold-label");
  const live = button.querySelector("[aria-live]");
  let phase = "idle", progress = 0, frame = 0, labelTimer = 0, resetTimer = 0, shown = "";

  function showLabel(key) {
    if (key === shown) return;
    shown = key;
    const text = key === "complete" ? completeLabel : key === "holding" ? holdingLabel : label;
    const next = document.createElement("span");
    next.className = "hold-text is-entering";
    next.innerHTML = (key === "complete" ? CHECK : TRASH) + `<span></span>`;
    next.lastChild.textContent = text;
    labelBox.querySelectorAll(".hold-text:not(.is-leaving)").forEach(old => { old.classList.add("is-leaving"); setTimeout(() => old.remove(), 200); });
    labelBox.append(next);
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
    button.toggleAttribute("data-holding", next === "holding");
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
