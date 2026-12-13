// Grade, class and number on the account page. Shown only to verified students; the timetable
// opens on the saved grade and class. Each step unlocks only after the one before it is chosen.
import { CLASS_COUNTS } from "./common.js";
import { closeSelects, setupSelect } from "./custom-select.js";

const box = document.getElementById("student-profile");
const save = document.getElementById("profile-save");
const status = document.getElementById("profile-status");
let csrf = null;

const say = (text, tone = "") => { status.textContent = text; status.className = "profile-status" + (tone ? " is-" + tone : ""); };
const range = (count, unit) => Array.from({length: count}, (_, i) => ({value: String(i + 1), label: i + 1 + unit}));
const NUMBERS = range(35, "번");

function sync() {
  const grade = gradeSelect.get(), klass = classSelect.get();
  classSelect.setDisabled(!grade);
  numberSelect.setDisabled(!klass);
  save.disabled = !(grade && klass && numberSelect.get());
}

// Moves on to the next step, opening it when it is still empty.
function next(select) {
  sync();
  if (!select.get()) select.open();
}

const field = name => box.querySelector(`[data-select="profile-${name}"]`);
const numberSelect = setupSelect(field("number"), {label: "번호", options: NUMBERS, value: "", placeholder: "선택", onChange: sync});
const classSelect = setupSelect(field("class"), {label: "반", options: [], value: "", placeholder: "선택", onChange: () => next(numberSelect)});
const gradeSelect = setupSelect(field("grade"), {label: "학년", options: range(3, "학년"), value: "", placeholder: "선택", onChange: grade => {
  classSelect.setOptions(range(CLASS_COUNTS[grade], "반"));
  if (!classSelect.get()) numberSelect.set("");
  next(classSelect);
}});
sync();

document.addEventListener("click", event => { if (!event.target.closest(".custom-select")) closeSelects(); });

async function load() {
  try {
    const r = await fetch("/api/auth/session", {cache: "no-store", credentials: "same-origin"});
    const b = await r.json();
    if (!r.ok || !b.user?.studentVerified) return;
    csrf = b.csrf;
    const profile = b.user.studentProfile;
    if (profile && CLASS_COUNTS[profile.grade]) {
      gradeSelect.set(String(profile.grade));
      classSelect.setOptions(range(CLASS_COUNTS[profile.grade], "반"), String(profile.class));
      if (classSelect.get()) numberSelect.set(String(profile.number));
      sync();
    }
    box.hidden = false;
    // Right after verification the page opens here, so the student enters it straight away.
    if (location.hash === "#student-profile") {
      box.scrollIntoView({block: "center"});
      if (profile) save.focus();
      else field("grade").querySelector(".select-trigger").focus();
    }
  } catch {}
}

save.addEventListener("click", async () => {
  const body = {grade: Number(gradeSelect.get()), class: Number(classSelect.get()), number: Number(numberSelect.get())};
  save.disabled = true; save.setAttribute("aria-busy", "true"); say("");
  try {
    const r = await fetch("/api/auth/student-profile", {method: "POST", credentials: "same-origin", cache: "no-store", headers: {"Content-Type": "application/json", "X-CSRF-Token": csrf || ""}, body: JSON.stringify(body)});
    const b = await r.json().catch(() => ({}));
    if (!r.ok || !b.ok) throw Error(b.error || "저장하지 못했어요.");
    say(`${b.studentProfile.grade}학년 ${b.studentProfile.class}반 ${b.studentProfile.number}번으로 저장했어요.`, "success");
  } catch (error) {
    say(error.message || "저장하지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
  } finally { save.removeAttribute("aria-busy"); sync(); }
});

void load();
