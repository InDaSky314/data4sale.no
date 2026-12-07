-- Launch waitlist: an email address and the day it was added, nothing else.
-- The whole table is deleted after the launch email goes out.
CREATE TABLE waitlist (
    email      TEXT    PRIMARY KEY,
    created_on TEXT    NOT NULL
);

-- One vote per account for the next server location. Goes when the account goes.
CREATE TABLE votes (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    location   TEXT    NOT NULL
);

CREATE INDEX votes_location ON votes(location);

-- Currencies received by mail. The first envelope in a new currency buys a month.
-- Public: shown on the pricing page. No link to any account.
CREATE TABLE currencies_seen (
    code       TEXT    PRIMARY KEY,
    name       TEXT    NOT NULL,
    first_seen TEXT    NOT NULL
);

-- Pending (unpaid) Monero payments. Deleted when credited, like pending_invoices.
-- address_index is the wallet subaddress the payment goes to.
CREATE TABLE pending_monero (
    address_index INTEGER PRIMARY KEY,
    address       TEXT    NOT NULL,
    account_id    INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    days          INTEGER NOT NULL CHECK (days > 0),
    amount_atomic INTEGER NOT NULL CHECK (amount_atomic > 0),
    expires_at    INTEGER NOT NULL
);

CREATE INDEX pending_monero_expires ON pending_monero(expires_at);
