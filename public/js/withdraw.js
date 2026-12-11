// The withdrawal page starts with a small grey button; the notice and the delete form open beneath it.
const toggle = document.querySelector("#withdraw-toggle");
const steps = document.querySelector("#withdraw-steps");
toggle?.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(open));
  steps.classList.toggle("is-open", open);
  steps.inert = !open;
});

// The sections below rise into view once as they are scrolled to.
const reveals = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in globalThis && reveals.length) {
  document.documentElement.classList.add("reveal-ready");
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add("is-visible"); seen.unobserve(entry.target); }
  }, {rootMargin: "0px 0px -12% 0px"});
  reveals.forEach(element => seen.observe(element));
}

// Phones and the shapes behind them tilt and drift with each section's place on screen (-1 below, 1 above).
const bands = [...document.querySelectorAll(".stay-hero, .stay-band")];
if (bands.length && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
