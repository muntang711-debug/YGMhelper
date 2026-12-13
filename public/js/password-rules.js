// New-password fields show the rules as a checklist that ticks itself while typing.
// The server only requires 10 characters; the other three nudge a stronger password.
// The strength bars above the list fill one per met rule.
export const RULES = [
  ["10자 이상", value => Array.from(value).length >= 10],
  ["영문 포함", value => /[A-Za-z]/.test(value)],
  ["숫자 포함", value => /\p{N}/u.test(value)],
  ["기호 포함", value => /[^\p{L}\p{N}\s]/u.test(value)]
];

export function mountPasswordRules(input) {
  const wrap = input.closest(".auth-field");
  const list = document.createElement("ul");
  list.className = "pw-rules";
  list.id = input.id + "-rules";
  const items = RULES.map(([label]) => {
    const item = document.createElement("li");
    item.innerHTML = '<span class="pw-mark" aria-hidden="true"><svg viewBox="0 0 20 20"><path pathLength="1" d="m6 10.2 2.7 2.7L14 7.6"/></svg></span>';
    item.append(label);
    return item;
  });
  list.append(...items);
  wrap.after(list);
  input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), list.id].filter(Boolean).join(" "));
  const update = () => RULES.forEach(([, test], i) => items[i].toggleAttribute("data-ok", test(input.value)));
  input.addEventListener("input", update);
  // form.reset() does not fire "input".
  input.form?.addEventListener("reset", () => setTimeout(update));
  update();
}
