// Bottom bar for the meal/timetable switch, adapted from "Bottom Bar" by designbookmark.com/motion.
// A pill slides under the picked tab and its width follows the tab while the labels open and close.
// The picked tab's label opens, the other closes to its icon, and the picked icon pops.
// Spring values are the ones the original component uses (pill 340/28, label 300/26, pop 520/14),
// stepped the same way (4 substeps, dt ≤ 1/30s).
const PILL = [340, 28];
const LABEL = [300, 26];
const POP = [520, 14];
const LABEL_GAP = 8;
const SUBSTEPS = 4;
const REST = 0.01;

export function mountBottomBar(bar) {
  if (!bar) return;
  const pill = bar.querySelector(".bottom-bar-pill");
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  // Reduced motion: critically damped, so nothing overshoots.
  const spring = (x, [k, c]) => ({x, v: 0, t: x, k, c: reduce?.matches ? 2 * Math.sqrt(k) : c});
  const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
  const settled = s => Math.abs(s.x - s.t) < REST && Math.abs(s.v) < REST;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  const tabs = [...bar.querySelectorAll('[role="tab"]')].map(el => {
    const label = el.querySelector(".bottom-bar-label");
    return {el, label, text: label.firstElementChild, icon: el.querySelector("svg"), full: 0, w: spring(0, LABEL), p: spring(1, POP)};
  });
  const x = spring(0, PILL), width = spring(0, PILL);
  let current = -1, frame = 0, last = 0;

  const selectedIndex = () => Math.max(0, tabs.findIndex(t => t.el.getAttribute("aria-selected") === "true"));
  const measure = () => tabs.forEach(t => { t.full = t.text.offsetWidth + LABEL_GAP; t.w.t = tabs.indexOf(t) === current ? t.full : 0; });

  function render() {
    for (const t of tabs) {
      const open = t.full ? clamp(t.w.x / t.full, 0, 1) : 0;
      t.label.style.width = `${Math.max(0, t.w.x).toFixed(2)}px`;
      t.label.style.paddingLeft = `${(open * LABEL_GAP).toFixed(2)}px`;
      t.label.style.opacity = clamp(open * 1.4 - 0.4, 0, 1).toFixed(3);
      t.icon.style.transform = Math.abs(t.p.x - 1) < 1e-4 ? "" : `scale(${t.p.x.toFixed(4)})`;
    }
    // The pill reads the tab's box every frame, so it follows the tab while the labels are still moving.
    const el = tabs[current].el;
    x.t = el.offsetLeft; width.t = el.offsetWidth;
    pill.style.transform = `translateX(${x.x.toFixed(2)}px)`;
    pill.style.width = `${width.x.toFixed(2)}px`;
  }

  function snap() {
    for (const s of [x, width, ...tabs.flatMap(t => [t.w, t.p])]) { s.x = s.t; s.v = 0; }
  }

  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1 / 30) / SUBSTEPS;
    last = now;
    const springs = [x, width, ...tabs.flatMap(t => [t.w, t.p])];
    for (let i = 0; i < SUBSTEPS; i++) springs.forEach(s => step(s, dt));
    render();
    if (springs.every(settled)) {
      snap(); render(); frame = 0;
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function select(index) {
    if (index === current) return;
    current = index;
    tabs.forEach((t, i) => { t.w.t = i === index ? t.full : 0; });
    if (!reduce?.matches) { tabs[index].p.x = 0.72; tabs[index].p.v = 6; }
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  }

  // Hidden on desktop: measure when the bar shows, and again once Pretendard has loaded.
  function settle() {
    if (!bar.offsetWidth) return;
    current = selectedIndex();
    measure(); render(); snap(); render();
    bar.classList.add("is-ready");
  }
  settle();
  document.fonts?.ready.then(settle);
  window.addEventListener("resize", () => { if (!frame) settle(); });

  const selection = new MutationObserver(() => {
    if (!bar.classList.contains("is-ready")) return settle();
    select(selectedIndex());
  });
  tabs.forEach(t => selection.observe(t.el, {attributes: true, attributeFilter: ["aria-selected"]}));
}
