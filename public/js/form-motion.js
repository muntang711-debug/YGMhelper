// Adds the springy text fields to every account input; new-password fields get the strength bars
// and, under them, the rule checklist (mounted first, so the bars land between field and list).
import { mountSpringyInput } from "./springy-input.js";
import { mountPasswordRules } from "./password-rules.js";
import { mountPasswordStrength } from "./password-strength.js";

document.querySelectorAll(".auth-field input").forEach(mountSpringyInput);
document.querySelectorAll('.auth-field input[name="password"][autocomplete="new-password"]').forEach(input => { mountPasswordRules(input); mountPasswordStrength(input); });
