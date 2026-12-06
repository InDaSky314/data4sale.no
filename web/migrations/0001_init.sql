-- Accounts: no email, no name, no timestamps beyond paid_until.
-- number_hash is an HMAC of the account number with a secret key held by the Worker,
-- so a leaked database alone doesn't reveal account numbers.
-- paid_until starts at the creation time (an account starts with no time), and accounts
-- are deleted 90 days after paid_until passes, so unpaid accounts don't pile up.
CREATE TABLE accounts (
    id          INTEGER PRIMARY KEY,
    number_hash TEXT    NOT NULL UNIQUE,
    paid_until  INTEGER NOT NULL
);

-- One row per device. addr is the tunnel address index:
-- IPv4 10.64.(addr >> 8).(addr & 255), IPv6 fd64:da7a::<addr in hex>.
-- 0 and 1 are reserved (network and server), 65535 is broadcast.
CREATE TABLE keys (
    public_key TEXT    PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    addr       INTEGER NOT NULL UNIQUE CHECK (addr BETWEEN 2 AND 65534)
);

CREATE INDEX keys_account ON keys(account_id);
CREATE INDEX accounts_paid_until ON accounts(paid_until);
