// The site's dropdown: a trigger button and a listbox menu inside a `.custom-select` root. The
// timetable (grade, class, teacher) and the account page (grade, class, number) share it.

export function closeSelects(except = null) {
  document.querySelectorAll(".custom-select.is-open").forEach((node) => {
    if (node !== except) {
      const restoreFocus = node.contains(document.activeElement);
      node.classList.remove("is-open");
      node.querySelector(".select-trigger")?.setAttribute("aria-expanded", "false");
      if (restoreFocus) node.querySelector(".select-trigger")?.focus();
    }
  });
}

// With a placeholder, a value that is not among the options leaves the select empty and shows the
// placeholder; without one it falls back to the first option. `onOpen` runs before the menu opens.
export function setupSelect(root, {label, options: initialOptions, value: defaultValue, placeholder = "", onChange, onOpen = () => {}}) {
  const trigger = root.querySelector(".select-trigger");
  const value = root.querySelector(".select-value");
  const menu = root.querySelector(".select-menu");
  menu.id = `${root.dataset.select}-options`;
  menu.setAttribute("aria-label", label);
  trigger.setAttribute("aria-controls", menu.id);
  let options = [];
  let current = "";
  let disabled = false;

  function choose(nextOptions, preferred) {
    options = [...nextOptions];
    current = options.some((option) => option.value === preferred)
      ? preferred
      : placeholder ? "" : (options[0]?.value || "");
  }

  function renderOptions() {
    menu.replaceChildren(...options.map((option, index) => {
      const button = document.createElement("button");
      const selected = option.value === current;
      button.className = "select-option" + (selected ? " is-selected" : "");
      button.style.setProperty("--option-index", index);
      button.type = "button";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      button.dataset.value = option.value;
      button.textContent = option.label;
      return button;
    }));

    value.textContent = options.find((option) => option.value === current)?.label ?? placeholder;
    root.classList.toggle("is-empty", !current);
    trigger.disabled = disabled;
    trigger.setAttribute("aria-disabled", String(disabled));
    trigger.setAttribute("aria-label", `${label} 선택, ${value.textContent}`);
  }

  function openAndFocus(index) {
    if (disabled) return;
    onOpen(); closeSelects(root);
    root.classList.add("is-open"); trigger.setAttribute("aria-expanded", "true");
    const buttons = menu.querySelectorAll(".select-option");
    const selected = options.findIndex(option => option.value === current);
    buttons[Math.max(0, Math.min(buttons.length - 1, index ?? selected))]?.focus();
  }

  root.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault(); closeSelects(); trigger.focus(); return;
    }
    const buttons = Array.from(menu.querySelectorAll(".select-option"));
    const index = buttons.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openAndFocus(index < 0 ? undefined : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length);
    } else if (index >= 0 && (event.key === "Home" || event.key === "End")) {
      event.preventDefault(); openAndFocus(event.key === "Home" ? 0 : buttons.length - 1);
    }
  });

  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    if (disabled) return;

    onOpen();
    const isOpen = root.classList.contains("is-open");
    closeSelects(root);

    if (isOpen) {
      root.classList.remove("is-open");
      trigger.setAttribute("aria-expanded", "false");
    } else {
      openAndFocus();
    }
  });

  menu.addEventListener("click", (event) => {
    event.stopPropagation();
    if (disabled) return;

    const option = event.target.closest(".select-option");
    if (!option) return;

    current = option.dataset.value;
    root.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    renderOptions();
    trigger.focus();
    onChange(current);
  });

  choose(initialOptions, defaultValue);
  renderOptions();

  return {
    get: () => current,
    set: (next) => {
      current = next;
      renderOptions();
    },
    open: () => openAndFocus(),
    setOptions: (nextOptions, preferredValue = current) => {
      choose(nextOptions, preferredValue);
      renderOptions();
    },
    setDisabled: (next) => {
      disabled = Boolean(next);
      if (disabled) {
        root.classList.remove("is-open");
        trigger.setAttribute("aria-expanded", "false");
      }
      renderOptions();
    }
  };
}
