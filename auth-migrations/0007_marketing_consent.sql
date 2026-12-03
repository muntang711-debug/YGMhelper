-- Optional consent to promotional email. Existing members default to not agreed.
-- marketing_email_at records when the member last agreed or withdrew.
ALTER TABLE members ADD COLUMN marketing_email INTEGER NOT NULL DEFAULT 0 CHECK(marketing_email IN (0,1));
ALTER TABLE members ADD COLUMN marketing_email_at INTEGER;
