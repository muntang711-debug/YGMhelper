// The withdrawal page starts with a small grey button; the notice and the delete form open beneath it.
const toggle = document.querySelector("#withdraw-toggle");
const steps = document.querySelector("#withdraw-steps");
toggle?.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(open));
  steps.classList.toggle("is-open", open);
  steps.inert = !open;
});

// Below it the scenes repeat for as long as the visitor keeps scrolling. Copies are hidden from screen readers.
const loop = document.querySelector(".stay-loop");
const more = document.querySelector(".stay-more");
if (loop && more && "IntersectionObserver" in globalThis) {
  new IntersectionObserver(entries => {
    if (!entries[0].isIntersecting) return;
    const copy = loop.cloneNode(true);
    copy.setAttribute("aria-hidden", "true");
    copy.inert = true;
    more.before(copy);
    request();
  }, {rootMargin: "0px 0px 1600px 0px"}).observe(more);
}

// Each scene pins while it scrolls past; its progress (0 to 1) drives the CSS as --t.
const scenes = document.getElementsByClassName("scene");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let queued = false;
function update() {
  queued = false;
  for (const scene of scenes) {
    const box = scene.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) continue;
    const t = Math.max(0, Math.min(1, -box.top / (box.height - innerHeight)));
    scene.style.setProperty("--t", t.toFixed(3));
    const count = scene.querySelector("[data-count]");
    if (count) count.textContent = (Number(count.dataset.count) * Math.min(1, t * 1.6)).toFixed(1);
  }
}
function request() { if (!calm && !queued) { queued = true; requestAnimationFrame(update); } }
addEventListener("scroll", request, {passive: true});
addEventListener("resize", request);
request();
