// Adds the springy text fields to every account input and the strength meter to new-password fields.
import { mountSpringyInput } from "./springy-input.js";
import { mountPasswordStrength } from "./password-strength.js";

document.querySelectorAll(".auth-field input").forEach(mountSpringyInput);
document.querySelectorAll('.auth-field input[name="password"][autocomplete="new-password"]').forEach(mountPasswordStrength);
