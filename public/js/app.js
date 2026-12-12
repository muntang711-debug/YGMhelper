import { civilDate, kstToday, timetableDate, dateParam, selectableRange, parseMealText, createSafeStorage, createRequestTracker, reloadKeepingView, takeKeptView } from "./common.js";
import { mountTabPill } from "./tab-pill.js";
import { closeSelects, setupSelect } from "./custom-select.js";

(() => {
  "use strict";

  const storage = createSafeStorage(() => localStorage);
  const requests = createRequestTracker();

  const state = {
    mobileView: "meal",
    timetableMode: "student",
    teacherId: "",
    date: kstToday(),
    grade: /^[1-3]$/.test(storage.getItem("ygmhelper-grade") || "") ? storage.getItem("ygmhelper-grade") : "1",
    className: /^\d{1,2}$/.test(storage.getItem("ygmhelper-class") || "") ? storage.getItem("ygmhelper-class") : "1",
    theme: null,
    calendarMonth: civilDate(kstToday().getUTCFullYear(), kstToday().getUTCMonth(), 1),
    calendarOpen: false,
    calendarDraftDate: kstToday()
  };

  const MEAL_RATING_OPTIONS = [
    { value: 5, label: "매우 맛있어요", icon: '<path d="M6.5 9.5 8.5 7.5l2 2M13.5 9.5l2-2 2 2"/><path class="rating-mouth" d="M7.5 13h9a4.5 4.5 0 0 1-9 0Z"/>' },
    { value: 4, label: "맛있어요", icon: '<circle class="rating-eye" cx="8.5" cy="9" r="1"/><circle class="rating-eye" cx="15.5" cy="9" r="1"/><path d="M7.5 13.5c1.5 4 7.5 4 9 0"/>' },
    { value: 3, label: "먹을 만해요", icon: '<circle class="rating-eye" cx="8.5" cy="9" r="1"/><circle class="rating-eye" cx="15.5" cy="9" r="1"/><path d="M8 15h8"/>' },
    { value: 2, label: "안 가도 돼요", icon: '<path d="m6.5 8 4 2m3-2 4 2M8 16l8-2"/>' },
    { value: 1, label: "가지 마세요", icon: '<path d="m7 7 3 3m0-3-3 3m7-3 3 3m0-3-3 3"/><path class="rating-mouth" d="M7.5 17a4.5 4.5 0 0 1 9 0Z"/>' }
  ];

  const els = {
    root: document.documentElement,
    body: document.body,
    themeToggle: document.getElementById("theme-toggle"),
    mobileSwitch: document.querySelector(".mobile-switch"),
    dateControl: document.querySelector(".global-toolbar .date-control"),
    views: {
      meal: document.getElementById("view-meal"),
      timetable: document.getElementById("view-timetable")
    },
    status: {
      meal: document.getElementById("meal-status"),
      timetable: document.getElementById("timetable-status")
    },
    cards: {
      meal: document.getElementById("meal-card")
    }
  };

  const clampDay = (year, monthIndex, day) => Math.min(
    day,
    civilDate(year, monthIndex + 1, 0).getUTCDate()
  );

  const pad = (value) => String(value).padStart(2, "0");

  function formatDateParam(date) {
    return [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())].join("");
  }

  function formatDateLabel(date) {
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
      weekday: "short"
    }).format(date);
  }

  function isSameDate(a, b) {
    return a.getUTCFullYear() === b.getUTCFullYear()
      && a.getUTCMonth() === b.getUTCMonth()
      && a.getUTCDate() === b.getUTCDate();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function setStatus(kind, message, tone = "") {
    const el = els.status[kind];
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.removeAttribute("data-tone");
      return;
    }

    el.hidden = false;
    el.textContent = message;
    if (tone) el.dataset.tone = tone;
    else delete el.dataset.tone;
  }

  // Skeleton in the shape of the meal card (menu rows, allergy pills, calories) with a light sweep over it.
  const SKELETON_ROWS = [[58, 1], [46, 1], [40, 1], [52, 1], [36, 1], [30, 0], [44, 0]];
  function setLoading(kind) {
    els.cards[kind].innerHTML = `
      <div class="meal-skeleton" role="status" aria-label="급식을 불러오고 있어요">
        <ul>${SKELETON_ROWS.map(([width, pill]) => `<li><i style="width:${width}%"></i>${pill ? "<b></b>" : ""}</li>`).join("")}</ul>
        <div class="meal-skeleton-foot"><i></i><b></b></div>
      </div>`;
  }

  function resolveInitialTheme() {
    const saved = storage.getItem("ygmhelper-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    state.theme = theme;
    els.root.dataset.theme = theme;
  }

  function initTheme() {
    applyTheme(resolveInitialTheme());

    // The new theme is saved and the page reloads into it, on the same date, tab and timetable mode.
    els.themeToggle.addEventListener("click", () => {
      storage.setItem("ygmhelper-theme", state.theme === "dark" ? "light" : "dark");
      reloadKeepingView({date: formatDateParam(state.date), mobileView: state.mobileView, timetableMode: state.timetableMode, teacherId: state.teacherId});
    });

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => {
      if (!storage.getItem("ygmhelper-theme")) {
        applyTheme(media.matches ? "dark" : "light");
      }
    });
  }

  function closeDatePicker() {
    const restoreFocus = document.activeElement?.closest(".date-picker");
    document.querySelector(".date-picker")?.remove();
    document.querySelector(".date-trigger")?.setAttribute("aria-expanded", "false");
    state.calendarOpen = false;
    state.calendarDraftDate = new Date(state.date);
    if (restoreFocus) els.dateControl.querySelector(".date-trigger")?.focus();
  }

  function closeFloatingMenus() {
    closeDatePicker();
    closeSelects();
  }

  function syncDateControl() {
    const label = els.dateControl.querySelector(".date-trigger span");
    if (label) label.textContent = formatDateLabel(state.date);
    const today = document.getElementById("date-today");
    if (today) today.disabled = isSameDate(state.date, kstToday());
    const prev = document.getElementById("date-prev"), next = document.getElementById("date-next");
    if (prev) prev.disabled = !stepSchoolDay(state.date, -1);
    if (next) next.disabled = !stepSchoolDay(state.date, 1);
  }

  // The nearest weekday before or after `from` that is still inside the selectable range, or null.
  function stepSchoolDay(from, delta) {
    const day = startOfDay(from);
    for (let i = 0; i < 7; i++) {
      day.setUTCDate(day.getUTCDate() + delta);
      if (!isDateSelectable(day)) return null;
      if (!getClosedReason(day)) return day;
    }
    return null;
  }

  function goToDate(date) {
    if (!date || isSameDate(date, state.date)) return;
    state.date = startOfDay(date);
    closeFloatingMenus();
    syncDateControl();
    refreshData();
  }

  function startOfDay(date) {
    return civilDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }

  function startOfMonth(date) {
    return civilDate(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }

  function getSelectableDateRange(now = kstToday()) {
    return selectableRange(now);
  }

  function isDateSelectable(date) {
    const { minDate, maxDate } = getSelectableDateRange();
    const value = startOfDay(date);
    return value >= minDate && value <= maxDate;
  }

  function canNavigateToMonth(year, monthIndex) {
    const { minDate, maxDate } = getSelectableDateRange();
    const monthStart = startOfMonth(civilDate(year, monthIndex, 1));
    const monthEnd = civilDate(year, monthIndex + 1, 0);
    return monthEnd >= minDate && monthStart <= maxDate;
  }

  function getClosedReason(date) {
    // Registered upstream data is authoritative; do not hide it with guessed holidays.
    return [0, 6].includes(date.getUTCDay()) ? { type: "weekend" } : null;
  }

  function makeDraftDate() {
    state.calendarDraftDate = civilDate(
      state.date.getUTCFullYear(),
      state.date.getUTCMonth(),
      state.date.getUTCDate()
    );
    state.calendarMonth = civilDate(
      state.calendarDraftDate.getUTCFullYear(),
      state.calendarDraftDate.getUTCMonth(),
      1
    );
  }

  function shiftCalendarMonth(delta) {
    const nextMonth = civilDate(
      state.calendarMonth.getUTCFullYear(),
      state.calendarMonth.getUTCMonth() + delta,
      1
    );

    if (!canNavigateToMonth(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth())) {
      return false;
    }

    const nextDay = clampDay(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth(),
      state.calendarDraftDate.getUTCDate()
    );
    const proposedDate = civilDate(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth(),
      nextDay
    );
    const { minDate, maxDate } = getSelectableDateRange();

    state.calendarMonth = nextMonth;
    state.calendarDraftDate = startOfDay(proposedDate) < minDate
      ? new Date(minDate)
      : startOfDay(proposedDate) > maxDate
        ? new Date(maxDate)
        : proposedDate;

    return true;
  }

  function calendarDaysMarkup() {
    const month = state.calendarMonth;
    const { minDate, maxDate } = getSelectableDateRange();
    const firstDay = civilDate(month.getUTCFullYear(), month.getUTCMonth(), 1);
    const lastDay = civilDate(month.getUTCFullYear(), month.getUTCMonth() + 1, 0);
    const startIndex = firstDay.getUTCDay();
    const totalCells = Math.ceil((startIndex + lastDay.getUTCDate()) / 7) * 7;
    const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
    const previousMonth = civilDate(month.getUTCFullYear(), month.getUTCMonth() - 1, 1);
    const nextMonth = civilDate(month.getUTCFullYear(), month.getUTCMonth() + 1, 1);
    const canPrevious = canNavigateToMonth(previousMonth.getUTCFullYear(), previousMonth.getUTCMonth());
    const canNext = canNavigateToMonth(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth());

    let cells = "";

    for (let i = 0; i < totalCells; i += 1) {
      const date = civilDate(month.getUTCFullYear(), month.getUTCMonth(), i - startIndex + 1);
      const outside = date.getUTCMonth() !== month.getUTCMonth();
      const selectable = !outside && startOfDay(date) >= startOfDay(minDate) && startOfDay(date) <= startOfDay(maxDate);
      const selected = isSameDate(date, state.calendarDraftDate);
      const today = isSameDate(date, kstToday());
      const closed = getClosedReason(date);

      cells += `
        <button
          class="calendar-day${outside ? " is-outside" : ""}${selected && selectable ? " is-selected" : ""}${today ? " is-today" : ""}${closed ? " is-closed" : ""}${!selectable ? " is-disabled" : ""}"
          type="button"
          data-date="${formatDateParam(date)}"
          aria-label="${formatDateLabel(date)}"
          aria-pressed="${selected && selectable}"
          tabindex="${selected && selectable ? "0" : "-1"}"
          ${today ? 'aria-current="date"' : ""}
          ${selectable ? "" : "disabled"}
        >${date.getUTCDate()}</button>`;
    }

    return `
      <div class="calendar-head">
        <button type="button" class="calendar-nav" data-cal-nav="-1" aria-label="이전 달"${canPrevious ? "" : " disabled"}>
          <svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"></path></svg>
        </button>
        <div class="calendar-title" aria-label="현재 선택한 달">
          ${month.getUTCFullYear()}년 ${month.getUTCMonth() + 1}월
        </div>
        <button type="button" class="calendar-nav" data-cal-nav="1" aria-label="다음 달"${canNext ? "" : " disabled"}>
          <svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>
        </button>
      </div>
      <div class="calendar-weekdays">
        ${weekdays.map((day) => `<div class="calendar-weekday">${day}</div>`).join("")}
      </div>
      <div class="calendar-grid">${cells}</div>`;
  }

  function renderCalendar(picker) {
    picker.innerHTML = calendarDaysMarkup();
  }

  function focusCalendarDay(picker) {
    picker.querySelector(`[data-date="${formatDateParam(state.calendarDraftDate)}"]:not(:disabled)`)?.focus();
  }

  function openDatePicker() {
    closeSelects();
    closeDatePicker();

    makeDraftDate();

    const picker = document.createElement("div");
    picker.className = "date-picker";
    picker.setAttribute("role", "dialog");
    picker.setAttribute("aria-label", "날짜 선택");
    picker.id = "date-picker";
    state.calendarOpen = true;
    picker.addEventListener("click", (event) => {
      event.stopPropagation();

      const nav = event.target.closest("[data-cal-nav]");
      if (nav) {
        const delta = Number(nav.dataset.calNav);
        if (shiftCalendarMonth(delta)) {
          picker.classList.toggle("is-month-forward", delta > 0);
          picker.classList.toggle("is-month-backward", delta < 0);
          renderCalendar(picker);
          focusCalendarDay(picker);
        }
        return;
      }

      const dateButton = event.target.closest("[data-date]");
      if (!dateButton) return;

      const value = dateButton.dataset.date;
      state.date = civilDate(
        Number(value.slice(0, 4)),
        Number(value.slice(4, 6)) - 1,
        Number(value.slice(6))
      );
      closeDatePicker();
      syncDateControl();
      refreshData();
    });

    picker.addEventListener("keydown", event => {
      const button = event.target.closest("[data-date]");
      if (!button) return;
      const offsets = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
      if (!(event.key in offsets)) return;
      event.preventDefault();
      const current = civilDate(Number(button.dataset.date.slice(0, 4)), Number(button.dataset.date.slice(4, 6)) - 1, Number(button.dataset.date.slice(6, 8)));
      current.setUTCDate(current.getUTCDate() + offsets[event.key]);
      if (!isDateSelectable(current)) return;
      state.calendarDraftDate = current;
      state.calendarMonth = startOfMonth(current);
      renderCalendar(picker);
      focusCalendarDay(picker);
    });

    renderCalendar(picker);
    els.dateControl.appendChild(picker);
    // Start the entrance animation only after the popup is attached and has a painted initial state.
    requestAnimationFrame(() => {
      if (picker.isConnected) picker.classList.add("is-opening");
    });

    els.dateControl.querySelector(".date-trigger").setAttribute("aria-expanded", "true");
    focusCalendarDay(picker);
  }

  function renderDateControl() {
    syncDateControl();

    const trigger = els.dateControl.querySelector(".date-trigger");
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.calendarOpen) closeDatePicker();
      else openDatePicker();
    });
    document.getElementById("date-today")?.addEventListener("click", () => goToDate(kstToday()));
    document.getElementById("date-prev")?.addEventListener("click", () => goToDate(stepSchoolDay(state.date, -1)));
    document.getElementById("date-next")?.addEventListener("click", () => goToDate(stepSchoolDay(state.date, 1)));
  }

  async function fetchJson(url, options = {}) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    options.signal?.addEventListener("abort", cancel, {once: true});
    if (options.signal?.aborted) cancel();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {...options, signal: controller.signal, headers: {Accept: "application/json", ...options.headers}, cache: "no-store"});
      const body = await response.json().catch(() => null);
      if (controller.signal.aborted) throw new DOMException("Request aborted", "AbortError");
      if (!response.ok || !body?.ok) throw new Error(body?.error || "요청을 처리하지 못했어요.");
      return body;
    } catch (error) {
      if (controller.signal.aborted && !options.signal?.aborted) throw new Error("응답 대기 시간이 초과됐어요. 다시 시도해 주세요.");
      throw error;
    } finally {
      window.clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
    }
  }

  // Weekends have no school lunch, so the meal card says so instead of asking NEIS.
  function renderWeekendMeal() {
    els.cards.meal.innerHTML =
      '<div class="empty-state"><div><h3>급식이 없는 날이에요</h3><p>주말에는 급식이 나오지 않아요.</p></div></div>';
  }

  const ALLERGENS = {
    1: "난류",
    2: "우유",
    3: "메밀",
    4: "땅콩",
    5: "대두",
    6: "밀",
    7: "고등어",
    8: "게",
    9: "새우",
    10: "돼지고기",
    11: "복숭아",
    12: "토마토",
    13: "아황산류",
    14: "호두",
    15: "닭고기",
    16: "쇠고기",
    17: "오징어",
    18: "조개류(굴·전복·홍합 포함)",
    19: "잣"
  };

  function extractAllergenNumbers(text) { return parseMealText(text).allergens; }

  function cleanMealLabel(text) { return parseMealText(text).label; }

  function removeAllergenModalNow(modal = document.querySelector(".allergen-modal")) {
    if (!modal) return;
    modal.remove();
    els.body.querySelector("#app").inert = Boolean(modal._previousInert);
    if (modal._returnFocus?.isConnected) modal._returnFocus.focus();
    document.body.classList.remove("modal-open");
  }

  // The dialog pops up in the middle of the screen (style.css dialog-pop) and shrinks away on close.
  // The badge that opened it stays where it is.
  function closeAllergenModal() {
    const modal = document.querySelector(".allergen-modal");
    if (!modal || modal.classList.contains("is-closing")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { removeAllergenModalNow(modal); return; }
    modal.classList.add("is-closing");
    modal.querySelector(".allergen-dialog")?.classList.add("is-closing");
    modal.querySelector(".allergen-backdrop")?.classList.add("is-closing");
    // Matches the 200ms dialog-pop-out animation in style.css.
    window.setTimeout(() => removeAllergenModalNow(modal), 220);
  }

  function activateAllergenModal(modal, originElement) {
    closeFloatingMenus();
    modal._returnFocus = originElement || document.activeElement;
    const app = els.body.querySelector("#app");
    modal._previousInert = app.inert;
    app.inert = true;
    modal.querySelector(".allergen-scroll").tabIndex = 0;
    modal.querySelector(".allergen-close").focus();
    modal.addEventListener("keydown", event => {
      if (event.key !== "Tab") return;
      const focusable = [...modal.querySelectorAll('button:not(:disabled), [tabindex="0"]')];
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
  }

  function openAllergenModal(numbers, menuName = "", originElement = null) {
    removeAllergenModalNow();

    const modal = document.createElement("div");
    modal.className = "allergen-modal";
    modal.innerHTML = `
      <div class="allergen-backdrop" data-allergen-close></div>
      <section class="allergen-dialog" role="dialog" aria-modal="true" aria-labelledby="allergen-title">
        <div class="allergen-header">
          <div>
            <h2 id="allergen-title">알레르기 정보</h2>
          </div>
          <button class="allergen-close" type="button" data-allergen-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        </div>
        ${menuName ? `<p class="allergen-menu-name">${escapeHtml(menuName)}</p>` : ""}
        <div class="allergen-scroll">
          <div class="allergen-list">
            ${numbers.length ? numbers.map((number, index) => `
              <div class="allergen-row is-used" style="--allergen-index:${index}">
                <span class="allergen-number">${number}</span>
                <span class="allergen-name">${escapeHtml(ALLERGENS[number])}</span>
              </div>`).join("") : '<div class="allergen-empty">표시된 알레르기 번호가 없어요.</div>'}
          </div>
        </div>
      </section>`;

    modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-allergen-close]")) closeAllergenModal();
    });

    document.body.appendChild(modal);
    document.body.classList.add("modal-open");

    activateAllergenModal(modal, originElement);
  }

  function openAllergenReferenceModal(numbers = [], originElement = null) {
    removeAllergenModalNow();

    const modal = document.createElement("div");
    modal.className = "allergen-modal";
    modal.innerHTML = `
      <div class="allergen-backdrop" data-allergen-close></div>
      <section class="allergen-dialog" role="dialog" aria-modal="true" aria-labelledby="allergen-title">
        <div class="allergen-header">
          <div>
            <h2 id="allergen-title">알레르기 번호 정보</h2>
          </div>
          <button class="allergen-close" type="button" data-allergen-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        </div>
        <div class="allergen-scroll">
          <div class="allergen-list">
            ${Object.entries(ALLERGENS).map(([number, name], index) => `
              <div class="allergen-row${numbers.includes(Number(number)) ? " is-used" : ""}" style="--allergen-index:${index}">
                <span class="allergen-number">${number}</span>
                <span class="allergen-name">${escapeHtml(name)}</span>
                ${numbers.includes(Number(number)) ? '<span class="allergen-used">오늘 사용</span>' : ""}
              </div>`).join("")}
          </div>
        </div>
      </section>`;

    modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-allergen-close]")) closeAllergenModal();
    });

    document.body.appendChild(modal);
    document.body.classList.add("modal-open");

    activateAllergenModal(modal, originElement);
  }

  function updateMealRatingPanel(panel, data) {
    if (!panel?.isConnected) return;

    const counts = data.counts || {};
    const total = Math.max(0, Number(data.total) || 0);
    const average = total > 0 && Number.isFinite(Number(data.average))
      ? Number(data.average).toFixed(1)
      : "아직 평가가 없어요";
    const averageElement = panel.querySelector(".rating-average");
    const totalElement = panel.querySelector(".rating-count");
    if (averageElement) {
      averageElement.textContent = average;
      averageElement.classList.toggle("is-empty", total === 0);
    }
    if (totalElement) totalElement.textContent = total + "표";

    const mine = Number(data.myRating) || 0;
    panel.querySelectorAll(".meal-rating-option").forEach((button) => {
      const rating = Number(button.dataset.rating);
      const count = Math.max(0, Number(counts[String(rating)]) || 0);
      const countElement = button.querySelector(".meal-rating-option-count");
      const fill = button.querySelector(".meal-rating-option-fill");
      const isSelected = mine === rating;

      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", isSelected ? "true" : "false");
      if (countElement) countElement.textContent = String(count);
      if (fill) fill.style.width = (total ? (count / total) * 100 : 0) + "%";
    });


  }

  function setupMealRating(date) {
    const ratingDate = String(date || formatDateParam(state.date));
    const token = requests.begin("rating", ratingDate, 0, true);
    let csrf = null;
    const panel = document.createElement("section");
    panel.className = "meal-rating-panel";
    panel.setAttribute("aria-label", "급식 맛 평가");
    panel.dataset.date = ratingDate;
    let canVote = false;
    let loaded = false;
    let busy = false;
    const title = "급식 맛 평가";
    panel.innerHTML = '<div class="meal-rating-heading"><div class="meal-rating-copy"><h3 class="meal-rating-title">' + title +
      '</h3></div><div class="meal-rating-summary" aria-live="polite"><strong class="rating-average">집계 중</strong><span class="rating-count">집계 중</span></div></div>' +
      '<div class="meal-rating-options" role="group" aria-label="맛 평가 등급">' + MEAL_RATING_OPTIONS.map(option =>
        '<button class="meal-rating-option" type="button" data-rating="' + option.value + '" aria-pressed="false" disabled>' +
        '<span class="meal-rating-option-label"><span class="meal-rating-icon" aria-hidden="true">' + '<svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="9.5"/>' + option.icon + '</svg>' + '</span><span class="meal-rating-option-name">' + escapeHtml(option.label) +
        '</span></span><span class="meal-rating-option-meter" aria-hidden="true"><span class="meal-rating-option-fill"></span></span><span class="meal-rating-option-count">0</span></button>'
      ).join("") + '</div><p class="meal-rating-status" role="status" hidden></p><button type="button" class="rating-retry" hidden>다시 시도</button><a class="rating-login" href="/login.html" hidden>로그인하고 평가하기</a>';
    els.cards.meal.appendChild(panel);
    const status = panel.querySelector(".meal-rating-status");
    const retry = panel.querySelector(".rating-retry");
    const live = () => panel.isConnected && token.current();
    const showStatus = message => { status.textContent = message; status.hidden = !message; };
    const syncButtons = () => {
      panel.querySelectorAll(".meal-rating-option").forEach(button => { button.disabled = busy || !loaded || !canVote; });
      retry.disabled = busy;
    };
    async function loadSummary() {
      if (busy || !live()) return;
      busy = true; retry.hidden = true; syncButtons();
      try {
        const data = await fetchJson("/api/meal-rating?date=" + encodeURIComponent(ratingDate), {signal: token.signal});
        if (!live()) return;
        loaded = true; csrf = data.csrf; canVote = ratingDate === dateParam(kstToday()) && data.canVote === true && !!csrf;
        const accessLink = panel.querySelector(".rating-login");
        accessLink.hidden = !data.requiresLogin && !data.requiresStudentVerification;
        // Voting needs a verified student, so guests go through login and then straight on to verification.
        accessLink.href = data.requiresLogin ? "/login.html?next=student-verification" : "/student-verification.html";
        accessLink.textContent = "학생 인증하고 평가하기";
        updateMealRatingPanel(panel, data);
        showStatus(data.requiresLogin ? "로그인하고 학생 인증을 마치면 평가할 수 있어요."
          : data.requiresStudentVerification ? "학생 인증을 마치면 평가할 수 있어요."
          : canVote ? "" : "평가는 오늘 급식에만 등록할 수 있어요.");
      } catch (error) {
        if (!live()) return;
        panel.querySelector(".rating-count").textContent = "집계 실패";
        showStatus(error.message || "집계를 불러오지 못했어요."); retry.hidden = false;
      } finally { busy = false; if (live()) syncButtons(); }
    }
    retry.addEventListener("click", () => { void loadSummary(); });
    panel.querySelectorAll(".meal-rating-option").forEach(button => {
      button.addEventListener("click", async () => {
        if (button.disabled || !live()) return;
        busy = true; syncButtons();
        try {
          const data = await fetchJson("/api/meal-rating", {method: "POST", headers: {"Content-Type": "application/json", "X-CSRF-Token": csrf}, signal: token.signal,
            body: JSON.stringify({date: ratingDate, rating: Number(button.dataset.rating)})});
          if (!live()) return;
          updateMealRatingPanel(panel, data); showStatus("");
        } catch (error) { if (live()) showStatus(error.message || "평가를 저장하지 못했어요. 다시 선택해 주세요."); }
        finally { busy = false; if (live()) syncButtons(); }
      });
    });
    void loadSummary();
  }

  function renderMeal(data) {
    if (!data?.items?.length) {
      els.cards.meal.innerHTML = `
        <div class="empty-state">
          <div>
            <h3>급식 정보가 없어요.</h3>
            <p>선택한 날짜에는 등록된 급식 데이터가 없어요.</p>
          </div>
        </div>`;
      return;
    }

    const mealAllergenNumbers = [...new Set(data.items.flatMap(item => extractAllergenNumbers(item)))].sort((a, b) => a - b);

    els.cards.meal.innerHTML = `
      <div class="meal-content">
        <ul class="meal-list">
          ${data.items.map((item, index) => {
            const raw = String(item);
            const numbers = extractAllergenNumbers(raw);
            const menuName = cleanMealLabel(raw);
            const numberLabel = numbers.join(".");

            return `<li class="meal-item" style="--meal-index:${index}">
              <span class="meal-name">${escapeHtml(menuName)}</span>
              ${numberLabel ? `<button class="meal-allergen-button" type="button" aria-haspopup="dialog" aria-label="${escapeHtml(menuName)} 알레르기 ${escapeHtml(numberLabel)}">${escapeHtml(numberLabel)}</button>` : ""}
            </li>`;
          }).join("")}
        </ul>
      </div>
      <div class="meal-footer">
        <div class="meal-calories">
          <span class="meal-calories-label">열량</span>
          <strong>${data.calories ? escapeHtml(data.calories) : "정보가 없어요"}</strong>
        </div>
        <button class="allergy-button" type="button" aria-haspopup="dialog">알레르기 번호 정보</button>
      </div>`;

    els.cards.meal.querySelectorAll(".meal-allergen-button").forEach((button) => {
      button.addEventListener("click", () => {
        const numbers = button.textContent.split(".").map(Number);
        const menuName = button.parentElement?.querySelector(".meal-name")?.textContent || "";
        openAllergenModal(numbers, menuName, button);
      });
    });

    els.cards.meal.querySelector(".allergy-button")?.addEventListener("click", () => {
      openAllergenReferenceModal(mealAllergenNumbers, els.cards.meal.querySelector(".allergy-button"));
    });

    setupMealRating(data.date || formatDateParam(state.date));
  }

  const weeklyContainer = document.getElementById("weekly-timetable");
  const weeklySkeleton = document.getElementById("weekly-skeleton");
  const WEEKDAYS = ["월", "화", "수", "목", "금"];
  const LOCATION_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 8c0 4-5.5 8.5-5.5 8.5S4.5 12 4.5 8a5.5 5.5 0 1 1 11 0Z"/><circle cx="10" cy="8" r="1.75"/></svg>';
  const MEMBERSHIP_GATE = '<div class="membership-gate"><h3>최신 시간표 확인하기</h3><p>로그인하고 컴시간 시간표를 확인하세요.</p><a class="primary-link" href="/login.html">로그인</a><a href="/signup.html">회원가입</a></div>';

  function lessonHtml(item) {
    if (!item) return '<span class="no-lesson" aria-label="수업이 없어요"></span>';
    const line = value => value ? `<span>${escapeHtml(value)}</span>` : "";
    return `<div class="weekly-lesson"><strong>${escapeHtml(item.subject || "수업 정보가 없어요")}</strong>${line(item.classLabel)}${line(item.teacher && String(item.teacher).trim())}${item.location ? `<span class="weekly-location">${LOCATION_ICON}${escapeHtml(item.location)}</span>` : ""}</div>`;
  }

  function weeklyHtml(data, selectedDate) {
    const days = Array.isArray(data.days) ? data.days : [];
    if (data.preview && !days.some(day => day.items?.length)) return '<p class="weekly-message">NEIS 미리보기 자료가 없어요.</p>' + MEMBERSHIP_GATE;
    if (days.length !== 5) return '<p class="weekly-message">주간 시간표가 없어요.</p>';
    const periods = Math.min(16, Math.max(data.preview ? 7 : 0, ...days.flatMap(day => (day.items || []).map(item => Number(item.period)))));
    if (!periods) return `<p class="weekly-message">${data.mode === "teacher" ? "선택한 선생님의 수업이 없어요." : "선택한 학급의 주간 시간표가 없어요."}</p>`;
    const caption = data.mode === "teacher" ? `${data.teacherName} 교사 주간 시간표` : `${state.grade}학년 ${state.className}반 주간 시간표`;
    const selected = day => day.date === selectedDate ? ' class="is-selected"' : "";
    const head = days.map((day, index) => `<th scope="col"${selected(day)}>${WEEKDAYS[index]}<span>${Number(day.date.slice(4, 6))}.${Number(day.date.slice(6, 8))}</span></th>`).join("");
    const rows = Array.from({length: periods}, (_, index) => {
      const period = index + 1, obscured = data.preview && period > 1;
      const cells = days.map(day => {
        const item = day.items?.find(lesson => Number(lesson.period) === period);
        const classes = [day.date === selectedDate && "is-selected", item?.changed && "is-changed"].filter(Boolean).join(" ");
        return `<td${classes ? ` class="${classes}"` : ""}${item?.changed ? ' aria-label="변경된 수업"' : ""}>${lessonHtml(item)}</td>`;
      }).join("");
      return `<tr${obscured ? ' class="preview-obscured" aria-hidden="true"' : ""}><th scope="row">${period}</th>${cells}</tr>`;
    }).join("");
    return `<table class="weekly-table"><caption class="sr-only">${escapeHtml(caption)}</caption><thead><tr><th scope="col">교시</th>${head}</tr></thead><tbody>${rows}</tbody></table>${data.preview ? MEMBERSHIP_GATE : ""}`;
  }

  function renderWeeklyTimetable(data) {
    weeklyContainer.classList.toggle("is-preview", !!data.preview);
    weeklyContainer.innerHTML = weeklyHtml(data, formatDateParam(state.date));
    weeklySkeleton.hidden = true;
    weeklyContainer.hidden = false;
  }

  // The last weekly timetable is kept on devices that stay signed in, so a return visit shows it at
  // once while the network copy loads. Signing out removes it.
  const TIMETABLE_CACHE = "ygmhelper-timetables-v1";
  function readTimetableCache() {
    try {
      const entries = JSON.parse(storage.getItem(TIMETABLE_CACHE) || "[]");
      return Array.isArray(entries) ? entries.filter(entry => Date.now() - entry.savedAt < 7 * 86400000) : [];
    } catch { return []; }
  }
  function saveTimetable(key, data) {
    const entries = readTimetableCache().filter(entry => entry.key !== key);
    if (data.keep) entries.unshift({key, savedAt: Date.now(), data});
    storage.setItem(TIMETABLE_CACHE, JSON.stringify(entries.slice(0, 6)));
  }

  function showTimetableLoading() {
    if (!weeklySkeleton.firstChild) {
      const headers = '<th><i></i><i></i></th>'.repeat(5);
      const cells = '<td><i></i><i></i></td>'.repeat(5);
      const rows = Array.from({length: 7}, (_, i) => `<tr><th scope="row">${i + 1}</th>${cells}</tr>`).join('');
      weeklySkeleton.innerHTML = `<table class="weekly-table weekly-skeleton-table" aria-hidden="true"><thead><tr><th>교시</th>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    weeklyContainer.hidden = true;
    weeklySkeleton.hidden = false;
  }

  let classSelect = null;
  let teacherSelect = null;
  let lastRefreshAt = 0;

  function classOptionsCacheKey(date = timetableDate(state.date), grade = state.grade) {
    const day = date.getUTCDay();
    const monday = civilDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (day === 0 ? 6 : day - 1));
    return formatDateParam(monday) + "-" + grade;
  }

  function classOptionsFromValues(values) {
    return [...new Set((Array.isArray(values) ? values : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 99))]
      .sort((a, b) => a - b).map(n => ({value: String(n), label: n + "반"}));
  }

  function readCachedClassOptions(date = timetableDate(state.date), grade = state.grade) {
    try {
      const cached = JSON.parse(storage.getItem("ygmhelper-classes-v2-" + classOptionsCacheKey(date, grade)) || "null");
      return cached?.expiresAt > Date.now() && Array.isArray(cached.values) ? cached.values : [];
    } catch { return []; }
  }

  // Signed-out visitors only get the grade 1 class 1 preview (the server enforces the same), so the
  // pickers lock there. Their saved choice in storage is left alone for when they sign in.
  let gradeSelect = null;
  let guestLocked = false;
  function lockToGuestClass() {
    if (guestLocked) return false;
    guestLocked = true;
    const changed = state.grade !== "1" || state.className !== "1";
    state.grade = "1";
    state.className = "1";
    gradeSelect?.set("1");
    gradeSelect?.setDisabled(true);
    classSelect?.setOptions([{value: "1", label: "1반"}], "1");
    classSelect?.setDisabled(true);
    for (const name of ["grade", "class"]) {
      document.querySelector(`[data-select="${name}"] .select-trigger`)?.setAttribute("title", "로그인하면 학년과 반을 바꿀 수 있어요");
    }
    return changed;
  }

  function applyClassOptions(values, persist = true, date = timetableDate(state.date), grade = state.grade) {
    if (guestLocked) return false;
    if (formatDateParam(date) !== formatDateParam(timetableDate(state.date)) || grade !== state.grade) return false;
    const options = classOptionsFromValues(values);
    if (!options.length) return false;
    const previous = state.className;
    state.className = options.some(option => option.value === previous) ? previous : options[0].value;
    storage.setItem("ygmhelper-class", state.className);
    classSelect?.setOptions(options, state.className);
    classSelect?.setDisabled(false);
    if (persist) storage.setItem("ygmhelper-classes-v2-" + classOptionsCacheKey(date, grade), JSON.stringify({values: options.map(o => Number(o.value)), expiresAt: Date.now() + 3600000}));
    return state.className !== previous;
  }

  async function loadMeal({force = false} = {}) {
    const date = new Date(state.date);
    const token = requests.begin("meal", formatDateParam(date), 60000, force);
    if (!token) return;
    requests.cancel("rating");
    removeAllergenModalNow();
    setStatus("meal", "");
    const closedReason = getClosedReason(date);
    if (closedReason) { renderWeekendMeal(); token.finish(true); return; }
    setLoading("meal");
    let success = false;
    try {
      const data = await fetchJson("/api/meal?date=" + formatDateParam(date), {signal: token.signal});
      if (!token.current()) return;
      renderMeal(data); success = true;
    } catch (error) {
      if (!token.current()) return;
      els.cards.meal.innerHTML = "";
      showLoadError("meal", () => loadMeal({force: true}));
    } finally { token.finish(success); }
  }

  let displayedTimetable = null;

  async function loadTimetable({force = false, retry = false} = {}) {
    // On a weekend the timetable shows the week after it, like Comcigan does.
    const date = timetableDate(new Date(state.date)), grade = state.grade, className = state.className;
    const teacherMode = state.timetableMode === "teacher";
    const key = state.timetableMode + "-" + formatDateParam(date) + "-" + (teacherMode ? state.teacherId : grade + "-" + className);
    const weekKey = state.timetableMode + "-" + classOptionsCacheKey(date, teacherMode ? "teacher" : grade) + "-" + (teacherMode ? state.teacherId : className);
    if (!force && displayedTimetable?.key === weekKey) {
      requests.cancel("timetable");
      setStatus("timetable", "");
      document.querySelector(".weekly-section").hidden = false;
      renderWeeklyTimetable(displayedTimetable.data);
      return;
    }

    const token = requests.begin("timetable", key, 5000, force);
    if (!token) return;
    setStatus("timetable", "");
    document.querySelector(".weekly-section").hidden = false;
    const kept = force ? null : readTimetableCache().find(entry => entry.key === weekKey)?.data;
    if (kept) {
      if (teacherMode) teacherSelect.setOptions(kept.teachers.map(t=>({value:t.id,label:t.name})),kept.teacherId);
      renderWeeklyTimetable(kept);
    } else showTimetableLoading();
    let success = false;
    try {
      const path = teacherMode ? "/api/teacher-timetable?date=" + formatDateParam(date) + "&teacher=" + encodeURIComponent(state.teacherId) : "/api/timetable?date=" + formatDateParam(date) + "&grade=" + grade + "&class=" + className + "&view=week";
      const data = await fetchJson(force ? path + "&fresh=1" : path, {signal: token.signal});
      if (!token.current()) return;
      saveTimetable(weekKey, data);
      if (teacherMode) { state.teacherId = data.teacherId; teacherSelect.setOptions(data.teachers.map(t=>({value:t.id,label:t.name})),data.teacherId); }
      if (!teacherMode && data.preview && lockToGuestClass() && !retry) {
        token.finish(true); await loadTimetable({force, retry: true}); return;
      }
      if (!teacherMode && data.classes?.length) applyClassOptions(data.classes, true, date, grade);
      if (!teacherMode && state.className !== className && !retry) {
        token.finish(true); await loadTimetable({force, retry: true}); return;
      }

      displayedTimetable = {key: teacherMode ? "teacher-" + classOptionsCacheKey(date,"teacher") + "-" + state.teacherId : weekKey, data};
      renderWeeklyTimetable(data); success = true;
      if (data.checkedAgo > 15000) void checkLatestTimetable(path, weekKey, data);
    } catch (error) {
      if (!token.current()) return;

      // A kept copy stays on screen under the error; otherwise the table is cleared.
      if (!kept) {
        weeklySkeleton.hidden = true;
        weeklyContainer.replaceChildren();
        weeklyContainer.classList.remove("is-preview");
        document.querySelector(".weekly-section").hidden = true;
      }
      showLoadError("timetable", () => loadTimetable({force: true}));
    } finally { token.finish(success); }
  }

  // The first answer comes from storage at once; if it was checked a while ago, ask Comcigan once
  // more in the background and redraw only if the week changed.
  async function checkLatestTimetable(path, weekKey, shown) {
    try {
      const data = await fetchJson(path + "&check=1");
      if (displayedTimetable?.data !== shown || JSON.stringify(data.days) === JSON.stringify(shown.days)) return;
      displayedTimetable.data = data;
      saveTimetable(weekKey, data);
      renderWeeklyTimetable(data);
    } catch { /* The stored answer stays on screen. */ }
  }

  function showLoadError(kind, retry) {
    setStatus(kind, (kind === "meal" ? "급식을" : "시간표를") + " 불러오지 못했어요.", "error");
    const button = document.createElement("button");
    button.className = "load-retry";
    button.type = "button";
    button.textContent = "다시 시도";
    button.addEventListener("click", retry);
    els.status[kind].append(button);
  }

  function refreshData({force = false} = {}) {
    lastRefreshAt = Date.now();
    const desktop = window.innerWidth > 760;
    if (desktop || state.mobileView === "meal") void loadMeal({force});
    if (desktop || state.mobileView === "timetable") void loadTimetable({force});
  }

  function switchMobileView(view) {
    state.mobileView = view;
    els.body.dataset.mobileView = view;

    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });

    closeFloatingMenus();

    if (window.innerWidth <= 760) {
      if (view === "meal") loadMeal();
      else loadTimetable();
    }
  }

  function init() {
    initTheme();
    // After a theme reload, come back to the date the visitor was on.
    const kept = takeKeptView();
    if (/^\d{8}$/.test(kept?.date || "")) {
      const date = civilDate(Number(kept.date.slice(0, 4)), Number(kept.date.slice(4, 6)) - 1, Number(kept.date.slice(6, 8)));
      if (isDateSelectable(date)) { state.date = date; state.calendarDraftDate = date; state.calendarMonth = startOfMonth(date); }
    }
    renderDateControl();
    document.querySelectorAll(".data-refresh").forEach(refresh => refresh.addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      closeFloatingMenus();
      lastRefreshAt = Date.now();
      try {
        if (button.dataset.refresh === "meal") await loadMeal({force: true});
        else await loadTimetable({force: true});
      } finally { button.disabled = false; button.removeAttribute("aria-busy"); }
    }));

    gradeSelect = setupSelect(document.querySelector('[data-select="grade"]'), {
      label: "학년",
      options: [1, 2, 3].map((value) => ({ value: String(value), label: `${value}학년` })),
      value: state.grade,
      onOpen: closeDatePicker,
      onChange: (value) => {
        state.grade = value;
        storage.setItem("ygmhelper-grade", value);

        const cached = readCachedClassOptions();
        if (cached.length) {
          applyClassOptions(cached, false);
        } else {
          classSelect?.setOptions(
            [{ value: state.className, label: `${state.className}반` }],
            state.className
          );
          classSelect?.setDisabled(false);
        }

        loadTimetable();
      }
    });

    teacherSelect = setupSelect(document.querySelector('[data-select="teacher"]'), {label: "선생님", options: [], value: "", onOpen: closeDatePicker, onChange: value=>{state.teacherId=value;void loadTimetable();}});
    document.querySelectorAll('[data-timetable-mode]').forEach(button=>button.addEventListener('click',()=>{
      if(button.disabled||state.timetableMode===button.dataset.timetableMode)return;
      state.timetableMode=button.dataset.timetableMode;closeSelects();requests.cancel('timetable');
      document.querySelectorAll('[data-timetable-mode]').forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
      document.querySelector('[data-select="teacher"]').hidden=state.timetableMode!=='teacher';
      for(const name of ['grade','class'])document.querySelector('[data-select="'+name+'"]').hidden=state.timetableMode==='teacher';
      void loadTimetable();
    }));
    // A verified student who saved a grade and class opens the timetable on it.
    window.addEventListener("membership-state", event => {
      const profile = event.detail.studentProfile;
      if (!profile) return;
      const grade = String(profile.grade), className = String(profile.class);
      if (state.grade === grade && state.className === className) return;
      // Saved here too, so the next visit asks for this class first instead of the old one.
      state.grade = grade; state.className = className;
      storage.setItem("ygmhelper-grade", grade); storage.setItem("ygmhelper-class", className);
      gradeSelect?.set(grade);
      classSelect?.setOptions([{value: className, label: className + "반"}], className);
      void loadTimetable();
    }, {once: true});
    window.addEventListener('membership-state',event=>{const button=document.querySelector('[data-timetable-mode="teacher"]');button.disabled=!event.detail.studentVerified;button.title=event.detail.studentVerified?'교사시간표':'학생 인증 후 이용할 수 있어요';if(event.detail.signedIn===false){storage.setItem(TIMETABLE_CACHE,"[]");if(lockToGuestClass())void loadTimetable();}});
    const cachedInitialClasses = readCachedClassOptions();

    classSelect = setupSelect(document.querySelector('[data-select="class"]'), {
      label: "반",
      options: cachedInitialClasses.length
        ? classOptionsFromValues(cachedInitialClasses)
        : [{ value: state.className, label: `${state.className}반` }],
      value: state.className,
      onOpen: closeDatePicker,
      onChange: (value) => {
        if (!value) return;
        state.className = value;
        storage.setItem("ygmhelper-class", value);
        loadTimetable();
      }
    });

    els.mobileSwitch.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        switchMobileView(button.dataset.view);
      });
    });

    els.mobileSwitch.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const view = event.key === "Home" ? "meal" : event.key === "End" ? "timetable" : state.mobileView === "meal" ? "timetable" : "meal";
      switchMobileView(view);
      els.mobileSwitch.querySelector(`[data-view="${view}"]`).focus();
    });
    mountTabPill(els.mobileSwitch, els.mobileSwitch.querySelector(".switch-indicator"));

    document.addEventListener("click", (event) => {
      if (!event.target.closest(".date-control")) closeDatePicker();
      if (!event.target.closest(".custom-select")) closeSelects();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (document.querySelector(".allergen-modal")) closeAllergenModal();
      else closeFloatingMenus();
    });

    let lastIsDesktop = window.innerWidth > 760;
    window.addEventListener("resize", () => {
      const isDesktop = window.innerWidth > 760;
      if (isDesktop === lastIsDesktop) return;
      lastIsDesktop = isDesktop;

      closeFloatingMenus();

      if (isDesktop) {
        loadMeal();
        loadTimetable();
      } else {
        switchMobileView(state.mobileView);
      }
    });

    // When the day changes while the page is open, follow it if the visitor was still on today.
    let lastToday = formatDateParam(kstToday());
    function resume() {
      if (document.visibilityState === "hidden") return;
      const today = kstToday(), todayKey = formatDateParam(today);
      const changed = todayKey !== lastToday;
      if (changed) {
        if (formatDateParam(state.date) === lastToday || !isDateSelectable(state.date)) state.date = today;
        lastToday = todayKey;
        closeFloatingMenus(); syncDateControl();
      }
      if (changed || Date.now() - lastRefreshAt > 30000) refreshData({force: true});
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.setInterval(() => { if (lastToday !== formatDateParam(kstToday())) resume(); }, 60000);

    // After a theme reload, come back to the tab and timetable mode the visitor was on.
    if (kept?.mobileView === "timetable" && window.innerWidth <= 760) document.querySelector('.nav-item[data-view="timetable"]')?.click();
    if (kept?.timetableMode === "teacher") {
      // The teacher button turns on only once membership says the visitor is a verified student.
      window.addEventListener("membership-state", event => {
        if (!event.detail.studentVerified) return;
        state.teacherId = String(kept.teacherId || "");
        document.querySelector('[data-timetable-mode="teacher"]')?.click();
      }, {once: true});
    }
    refreshData();
  }

  init();
})();
