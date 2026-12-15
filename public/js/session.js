// One /api/auth/session request per page, shared by every script on it (the account page has four).
// Resolves to {ok, body}: ok is the HTTP status check; a network or JSON failure rejects, as fetch did.
let pending;
export function readSession() {
  pending ||= fetch("/api/auth/session", {cache: "no-store", credentials: "same-origin"}).then(async r => ({ok: r.ok, body: await r.json()}));
  return pending;
}
