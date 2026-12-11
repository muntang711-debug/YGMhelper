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
