// Sign-up step 2: enter the 6-digit code from the email, then choose a password.
import { mountOtpCode } from "./otp-code.js";

const $ = selector => document.querySelector(selector);
const form = $("#verify-code-form");
const target = $("#code-target");
const codeStatus = $("#code-status");
const formStatus = $("#form-status");
const passwordStep = $("#password-step");
const resendButton = $("#resend-code");
const submit = passwordStep.querySelector('[type="submit"]');
let code = "", checking = false, submitting = false, resendTimer = 0;

const say = (element, text, tone = "") => { element.textContent = text; element.className = element.className.replace(/\s*is-(error|success)/g, "") + (tone ? ` is-${tone}` : ""); };

async function api(path, body) {
  const response = await fetch("/api/auth/" + path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {"Content-Type": "application/json"},
    ...(body ? {body: JSON.stringify(body)} : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    const error = Error(data.error || "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
    error.code = data.code;
    error.field = data.field;
    error.resendAt = data.resendAt;
    throw error;
  }
  return data;
}

const otp = mountOtpCode($("#otp"), {onComplete: checkCode});

async function checkCode(value) {
  if (checking) return;
  checking = true;
  say(codeStatus, "");
  try {
    await api("verify-code", {code: value});
    code = value;
    otp.success("확인됐어요");
    say(codeStatus, "");
    resendButton.hidden = true;
    passwordStep.hidden = false;
    setTimeout(() => form.elements.password.focus(), 700);
  } catch (error) {
    say(codeStatus, error.message, "error");
    if (["CODE_LOCKED", "CODE_EXPIRED"].includes(error.code)) otp.disable(true);
    else otp.error();
  } finally {
    checking = false;
  }
}

function countdown(until) {
  clearInterval(resendTimer);
  const update = () => {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    resendButton.disabled = seconds > 0;
    resendButton.textContent = seconds > 0 ? `코드 다시 받기 (${seconds}초)` : "코드 다시 받기";
    if (seconds <= 0) clearInterval(resendTimer);
  };
  update();
  resendTimer = setInterval(update, 1000);
}

resendButton.addEventListener("click", async () => {
  resendButton.disabled = true;
  try {
    const data = await api("resend-code", {});
    otp.disable(false);
    otp.reset();
    otp.focus();
    say(codeStatus, "새 코드를 보냈어요.", "success");
    countdown(data.resendAt || Date.now() + 60000);
  } catch (error) {
    say(codeStatus, error.message, "error");
    if (error.resendAt) countdown(error.resendAt);
    else resendButton.disabled = false;
  }
});

// Password toggles, the same behaviour as the other account pages.
document.querySelectorAll(".password-toggle").forEach(toggle => {
  const input = document.getElementById(toggle.getAttribute("aria-controls"));
  const label = toggle.closest(".auth-field").querySelector("label").textContent;
  const show = visible => { input.type = visible ? "text" : "password"; toggle.setAttribute("aria-pressed", String(visible)); toggle.setAttribute("aria-label", label + (visible ? " 숨기기" : " 표시")); };
  toggle.addEventListener("pointerdown", event => event.preventDefault());
  toggle.addEventListener("click", () => show(input.type === "password"));
});

function fieldError(input, text) {
  const field = input.closest(".auth-field");
  field.classList.add("is-invalid");
  input.setAttribute("aria-invalid", "true");
  let note = document.getElementById(input.id + "-error");
  if (!note) { note = document.createElement("p"); note.className = "field-error"; note.id = input.id + "-error"; field.after(note); }
  note.textContent = text;
  input.setAttribute("aria-describedby", note.id);
  field.classList.remove("auth-shake"); void field.offsetWidth; field.classList.add("auth-shake");
}
function clearError(input) {
  input.closest(".auth-field").classList.remove("is-invalid");
  input.removeAttribute("aria-invalid");
  input.removeAttribute("aria-describedby");
  document.getElementById(input.id + "-error")?.remove();
}
for (const name of ["password", "confirm"]) form.elements[name].addEventListener("input", event => clearError(event.target));

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (submitting || passwordStep.hidden) return;
  const {password, confirm} = form.elements;
  clearError(password); clearError(confirm);
  const length = Array.from(password.value).length;
  if (length < 10) fieldError(password, "비밀번호를 10자 이상 입력해 주세요.");
  else if (length > 64) fieldError(password, "비밀번호가 너무 길어요.");
  if (confirm.value !== password.value) fieldError(confirm, confirm.value ? "비밀번호가 일치하지 않아요." : "비밀번호를 다시 입력해 주세요.");
  const invalid = form.querySelector(".auth-field.is-invalid input");
  if (invalid) { invalid.focus(); say(formStatus, "입력한 내용을 확인해 주세요.", "error"); return; }

  submitting = true;
  submit.disabled = true;
  submit.setAttribute("aria-busy", "true");
  say(formStatus, "");
  try {
    await api("verify", {code, password: password.value});
    form.reset();
    location.replace("/");
  } catch (error) {
    if (error.field === "password") fieldError(password, error.message);
    say(formStatus, error.message, "error");
    if (["CODE_LOCKED", "CODE_EXPIRED"].includes(error.code)) {
      passwordStep.hidden = true;
      resendButton.hidden = false;
      otp.reset();
      otp.disable(true);
      say(codeStatus, error.message, "error");
    }
  } finally {
    submitting = false;
    submit.disabled = false;
    submit.removeAttribute("aria-busy");
  }
});

async function main() {
  const status = await api("verify-status");
  if (!status.pending) {
    target.textContent = "이 브라우저에는 인증을 기다리는 가입 신청이 없어요. 가입한 브라우저에서 코드를 입력하거나, 이메일 주소로 새 코드를 받아 주세요.";
    otp.disable(true);
    resendButton.hidden = true;
    return;
  }
  target.replaceChildren(document.createElement("b"), " 주소로 보낸 6자리 코드를 입력해 주세요.");
  target.firstChild.textContent = status.email;
  if (status.expired) { otp.disable(true); say(codeStatus, "코드가 만료됐어요. 새 코드를 받아 주세요.", "error"); }
  else otp.focus();
  countdown(status.resendAt || 0);
}
main().catch(error => say(codeStatus, error.message, "error"));
