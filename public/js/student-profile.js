// Grade, class and number on the account page. Shown only to verified students; the timetable
// opens on the saved grade and class.
const box = document.getElementById("student-profile");
const grade = document.getElementById("profile-grade");
const klass = document.getElementById("profile-class");
const number = document.getElementById("profile-number");
const save = document.getElementById("profile-save");
const status = document.getElementById("profile-status");
let csrf = null;

const say = (text, tone = "") => { status.textContent = text; status.className = "profile-status" + (tone ? " is-" + tone : ""); };

async function load() {
  try {
    const r = await fetch("/api/auth/session", {cache: "no-store", credentials: "same-origin"});
    const b = await r.json();
    if (!r.ok || !b.user?.studentVerified) return;
    csrf = b.csrf;
    const profile = b.user.studentProfile;
    if (profile) { grade.value = String(profile.grade); klass.value = String(profile.class); number.value = String(profile.number); }
    box.hidden = false;
    // Right after verification the page opens here, so the student enters it straight away.
    if (location.hash === "#student-profile") { box.scrollIntoView({block: "center"}); (profile ? save : klass).focus(); if (!profile) say("학년·반·번호를 입력하면 시간표가 내 반으로 열려요."); }
  } catch {}
}

save?.addEventListener("click", async () => {
  const body = {grade: Number(grade.value), class: Number(klass.value), number: Number(number.value)};
  if (!Number.isInteger(body.class) || body.class < 1 || body.class > 20) { say("반을 1~20 사이로 입력해 주세요.", "error"); klass.focus(); return; }
  if (!Number.isInteger(body.number) || body.number < 1 || body.number > 50) { say("번호를 1~50 사이로 입력해 주세요.", "error"); number.focus(); return; }
  save.disabled = true; say("저장하고 있어요.");
  try {
    const r = await fetch("/api/auth/student-profile", {method: "POST", credentials: "same-origin", cache: "no-store", headers: {"Content-Type": "application/json", "X-CSRF-Token": csrf || ""}, body: JSON.stringify(body)});
    const b = await r.json().catch(() => ({}));
    if (!r.ok || !b.ok) throw Error(b.error || "저장하지 못했어요.");
    say(`${b.studentProfile.grade}학년 ${b.studentProfile.class}반 ${b.studentProfile.number}번으로 저장했어요.`, "success");
  } catch (error) {
    say(error.message || "저장하지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
  } finally { save.disabled = false; }
});

if (box) void load();
