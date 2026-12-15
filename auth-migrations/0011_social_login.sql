-- Sign-in with other services (Google, Kakao and so on). A member may link one account per service.
-- Members who signed up through a service have no password ('') and may have no email.
CREATE TABLE IF NOT EXISTS member_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  email TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject),
  UNIQUE (member_id, provider)
);
-- A sign-in that is under way: the round trip to the service, then the sign-up form for a new member.
-- Only a hash of the browser's cookie is kept. Rows live ten (round trip) or thirty (sign-up) minutes.
CREATE TABLE IF NOT EXISTS oauth_flows (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('start','signup')),
  provider TEXT NOT NULL,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_flows_expiry ON oauth_flows(expires_at);
