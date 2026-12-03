// Stretchy tab pill for the meal/timetable switch, adapted from "Tab Pill" by designbookmark.com/motion.
// Each edge of the pill rides its own spring. The edge facing the move is stiff and the trailing edge is
// soft, so the pill stretches toward the new tab and then pulls its tail in. Spring values are the
// ones the original component uses (lead 620/40, trail 170/19), stepped the same way (4 substeps, dt ≤ 1/30s).
const LEAD = [620, 40];
const TRAIL = [170, 19];
const SUBSTEPS = 4;
const REST = 0.05;

export function mountTabPill(container, pill) {
  if (!container || !pill) return () => {};
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const spring = x => ({x, v: 0, t: x, k: LEAD[0], c: LEAD[1]});
  // Reduced motion: critically damped, so the pill glides without stretching or overshoot.
  const tune = (s, [k, c]) => { s.k = k; s.c = reduce?.matches ? 2 * Math.sqrt(k) : c; };
  const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
  const left = spring(0), right = spring(0);
  let current = -1, frame = 0, last = 0;

  const selectedIndex = () => Math.max(0, tabs.findIndex(tab => tab.getAttribute("aria-selected") === "true"));
  const render = () => {
    pill.style.transform = `translateX(${left.x.toFixed(2)}px)`;
    pill.style.width = `${Math.max(0, right.x - left.x).toFixed(2)}px`;
  };
  const settled = s => Math.abs(s.x - s.t) < REST && Math.abs(s.v) < REST;

  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    for (let i = 0; i < SUBSTEPS; i++) { step(left, dt / SUBSTEPS); step(right, dt / SUBSTEPS); }
    if (settled(left) && settled(right)) {
      left.x = left.t; right.x = right.t; left.v = right.v = 0;
      render();
      frame = 0;
      return;
    }
    render();
    frame = requestAnimationFrame(tick);
  }

  function moveTo(index, snap = false) {
    const tab = tabs[index];
    if (!tab || !tab.offsetWidth) return; // hidden on desktop; measured again when it shows
    const forward = index > current;
    current = index;
    left.t = tab.offsetLeft;
    right.t = tab.offsetLeft + tab.offsetWidth;
    if (forward) { tune(right, LEAD); tune(left, TRAIL); } else { tune(left, LEAD); tune(right, TRAIL); }
    if (snap) {
      left.x = left.t; right.x = right.t; left.v = right.v = 0;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      render();
      return;
    }
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  }

  container.classList.add("has-tab-pill");
  moveTo(selectedIndex(), true);

  const selection = new MutationObserver(() => {
    const index = selectedIndex();
    if (index !== current) moveTo(index);
  });
  tabs.forEach(tab => selection.observe(tab, {attributes: true, attributeFilter: ["aria-selected"]}));

  // Layout changes (rotation, font load, switching from desktop to mobile) re-measure without animating.
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => { current = -1; moveTo(selectedIndex(), true); }) : null;
  resize?.observe(container);

  return () => {
    selection.disconnect();
    resize?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    container.classList.remove("has-tab-pill");
  };
}
