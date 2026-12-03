// Account deletion needs a 1.2-second hold instead of a single click.
import { mountHoldButton } from "./hold-button.js";

const form = document.querySelector("#account-form");
const button = form?.querySelector('button[type="submit"]');
if (form && button) {
  const hold = mountHoldButton(button, {
    label: "길게 눌러 계정 삭제",
    holdingLabel: "손을 떼지 말고 계속 눌러 주세요",
    completeLabel: "계정을 삭제하고 있어요",
    onComplete: () => form.requestSubmit(button)
  });
  // If the server refuses (for example a wrong password), auth.js shows the error; bring the button back.
  new MutationObserver(() => { if (document.querySelector("#form-status")?.classList.contains("is-error")) hold.reset(); })
    .observe(document.querySelector("#form-status"), {attributes: true, attributeFilter: ["class"]});
}
