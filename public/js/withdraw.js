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

// Each scene pins while it scrolls past; its progress (0 to 1) drives the CSS as --t. The hero tray also
// turns away as the hero scrolls up (--hs). Every box is read before anything is written, so the page is
// laid out once per frame however many scene copies the loop has added.
const scenes = document.getElementsByClassName("scene");
const hero = document.querySelector(".stay-hero");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = n => Math.max(0, Math.min(1, n));
let queued = false;
function update() {
  queued = false;
  const view = innerHeight;
  const boxes = Array.from(scenes, scene => scene.getBoundingClientRect());
  const heroTop = hero?.getBoundingClientRect().top, heroHeight = hero?.offsetHeight;
  boxes.forEach((box, i) => {
    if (box.bottom < 0 || box.top > view) return;
    const t = clamp(-box.top / (box.height - view));
    scenes[i].style.setProperty("--t", t.toFixed(3));
    const count = scenes[i].querySelector("[data-count]");
    if (count) count.textContent = (Number(count.dataset.count) * Math.min(1, t * 1.6)).toFixed(1);
  });
  if (hero) hero.style.setProperty("--hs", clamp(-heroTop / heroHeight).toFixed(3));
}
function request() { if (!calm && !queued) { queued = true; requestAnimationFrame(update); } }
addEventListener("scroll", request, {passive: true});
addEventListener("resize", request);
request();

// The hero tray follows the pointer, or the phone's tilt.
if (hero && !calm) {
  const aim = (x, y) => { hero.style.setProperty("--mx", x.toFixed(3)); hero.style.setProperty("--my", y.toFixed(3)); };
  hero.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    const box = hero.getBoundingClientRect();
    aim((event.clientX - box.left) / box.width * 2 - 1, (event.clientY - box.top) / box.height * 2 - 1);
  });
  hero.addEventListener("pointerleave", () => aim(0, 0));
  addEventListener("deviceorientation", event => {
    if (event.gamma == null) return;
    aim(Math.max(-1, Math.min(1, event.gamma / 30)), Math.max(-1, Math.min(1, (event.beta - 45) / 30)));
  });
}
