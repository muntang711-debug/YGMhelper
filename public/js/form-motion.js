// Adds the springy text fields to every account input and the rule checklist to new-password fields.
import { mountSpringyInput } from "./springy-input.js";
import { mountPasswordRules } from "./password-rules.js";

document.querySelectorAll(".auth-field input").forEach(mountSpringyInput);
document.querySelectorAll('.auth-field input[name="password"][autocomplete="new-password"]').forEach(mountPasswordRules);
