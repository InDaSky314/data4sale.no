-- Pending (unpaid) Lightning invoices only.
-- Rows are deleted atomically upon settlement (or by the daily cron once expired),
-- so no paid invoice history remains linked to accounts.
CREATE TABLE pending_invoices (
    payment_hash TEXT    PRIMARY KEY,
    account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider     TEXT    NOT NULL,
    days         INTEGER NOT NULL CHECK (days > 0),
    amount_sats  INTEGER NOT NULL CHECK (amount_sats > 0),
    expires_at   INTEGER NOT NULL
);

CREATE INDEX pending_invoices_expires ON pending_invoices(expires_at);
