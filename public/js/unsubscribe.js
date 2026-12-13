// Unsubscribe page opened from a promotional mail. The signed token arrives in the fragment, so it never
// reaches server logs; it is removed from the address bar before anything else happens.
const token = new URLSearchParams(location.hash.slice(1)).get("t") || "";
history.replaceState(null, "", location.pathname);
const button = document.getElementById("unsubscribe");
const status = document.getElementById("unsubscribe-status");
const copy = document.getElementById("unsubscribe-copy");
if (!token) {
  copy.textContent = "수신 거부 링크가 올바르지 않아요. 로그인한 뒤 계정 관리에서 끌 수 있어요.";
  button.hidden = true;
}
button.addEventListener("click", async () => {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  status.textContent = "";
  try {
    const response = await fetch("/api/auth/unsubscribe?t=" + encodeURIComponent(token), {method: "POST", cache: "no-store"});
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(body.error || "처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
    copy.textContent = "수신 거부했어요.";
    button.hidden = true;
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});
