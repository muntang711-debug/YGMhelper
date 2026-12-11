-- One-time admin keys are now checked against hashes in the ADMIN_KEY_HASHES secret; the ticket flow is gone.
DROP TABLE IF EXISTS admin_key_tickets;
DROP TABLE IF EXISTS admin_issued_keys;
