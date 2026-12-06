-- Prepaid vouchers: stored only as HMAC-SHA256 hashes (domain-separated from accounts).
-- Deleted atomically on redemption so no spent voucher history links back to an account.
CREATE TABLE vouchers (
    code_hash TEXT    PRIMARY KEY,
    days      INTEGER NOT NULL CHECK (days BETWEEN 1 AND 365)
);
