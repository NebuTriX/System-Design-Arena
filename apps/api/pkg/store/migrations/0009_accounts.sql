-- Sign-in (buildathon: Firebase Auth). One account per Firebase user, tied to
-- one player ID: the guest ID the browser played as before signing in, or a
-- fresh one. A player ID in this table can only be used with that account's token.
CREATE TABLE accounts (
    uid        TEXT PRIMARY KEY,
    player_id  TEXT NOT NULL UNIQUE,
    email      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
