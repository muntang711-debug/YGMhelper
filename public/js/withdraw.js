// The withdrawal page starts with a small grey button; the notice and the delete form open beneath it.
const toggle = document.querySelector("#withdraw-toggle");
const steps = document.querySelector("#withdraw-steps");
toggle?.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(open));
  steps.classList.toggle("is-open", open);
  steps.inert = !open;
});

// Below it the landing bands repeat as the visitor keeps scrolling. Copies are hidden from screen readers.
const MAX_ROUNDS = 20;
const loop = document.querySelector(".stay-loop");
const more = document.querySelector(".stay-more");
const bands = document.getElementsByClassName("band");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const io = "IntersectionObserver" in globalThis;

if (loop && io) {
  if (!calm) document.documentElement.classList.add("reveal-ready");
  const shown = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add("is-visible"); shown.unobserve(entry.target); }
  }, {rootMargin: "0px 0px -12% 0px"});
  // Shapes only animate while their band is on screen.
  const live = new IntersectionObserver(entries => {
    for (const entry of entries) entry.target.classList.toggle("is-live", entry.isIntersecting);
  });
  const watch = root => {
    root.querySelectorAll(".reveal").forEach(element => shown.observe(element));
    root.querySelectorAll(".band").forEach(band => live.observe(band));
  };
  watch(document);

  let rounds = 0;
  new IntersectionObserver((entries, observer) => {
    if (!entries[0].isIntersecting) return;
    const copy = loop.cloneNode(true);
    copy.dataset.round = String(++rounds % 3);
    copy.setAttribute("aria-hidden", "true");
    copy.inert = true;
    more.before(copy);
    watch(copy);
    if (rounds >= MAX_ROUNDS) observer.disconnect();
  }, {rootMargin: "0px 0px 1200px 0px"}).observe(more);
}

// Phones and shapes tilt and drift with each band's place on screen (-1 below, 1 above).
if (bands.length && !calm) {
  let queued = false;
  const update = () => {
    queued = false;
    const half = innerHeight / 2;
    for (const band of bands) {
      const box = band.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight) continue;
      const p = (box.top + box.height / 2 - half) / (half + box.height / 2);
      band.style.setProperty("--p", Math.max(-1, Math.min(1, p)).toFixed(3));
    }
  };
  const request = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener("scroll", request, {passive: true});
  addEventListener("resize", request);
  update();
}
