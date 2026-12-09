-- One row per member per promotional campaign, written before the mail goes out,
-- so a repeated or concurrent admin send never mails the same member twice.
CREATE TABLE IF NOT EXISTS campaign_sends (
  campaign TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (campaign, member_id)
);
