// Promotional email opt-in on the account page. The server records the date and mails the result.
const box = document.getElementById("marketing-email");
const state = document.getElementById("marketing-state");
const status = document.getElementById("marketing-status");
let csrf = null;

const dateText = at => new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric"}).format(new Date(at));
function describe(agreed, at) {
  if (agreed) return at ? `${dateText(at)}에 동의했어요.` : "받고 있어요.";
  return at ? `${dateText(at)}에 동의를 철회했어요. 받지 않고 있어요.` : "받지 않고 있어요.";
}
const say = (text, tone = "") => { status.textContent = text; status.className = "marketing-status" + (tone ? " is-" + tone : ""); };

async function load() {
  try {
    const r = await fetch("/api/auth/session", {cache: "no-store", credentials: "same-origin"});
    const b = await r.json();
    if (!r.ok || !b.user) return;
    csrf = b.csrf;
    box.checked = !!b.user.marketingEmail;
    state.textContent = describe(!!b.user.marketingEmail, b.user.marketingEmailAt);
    box.disabled = !csrf;
  } catch {
    state.textContent = "수신 설정을 불러오지 못했어요. 새로고침해 주세요.";
  }
}

box?.addEventListener("change", async () => {
  const wanted = box.checked;
  box.disabled = true; say("저장하고 있어요.");
  try {
    const r = await fetch("/api/auth/marketing", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: {"Content-Type": "application/json", "X-CSRF-Token": csrf || ""},
      body: JSON.stringify({marketingEmail: wanted})
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok || !b.ok) throw Error(b.error || "수신 설정을 바꾸지 못했어요.");
    box.checked = b.marketingEmail;
    state.textContent = describe(b.marketingEmail, b.marketingEmailAt);
    say("처리 결과를 이메일로도 보내 드렸어요.", "success");
  } catch (error) {
    box.checked = !wanted;
    say(error.message || "수신 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.", "error");
  } finally {
    box.disabled = !csrf;
  }
});

if (box) void load();
