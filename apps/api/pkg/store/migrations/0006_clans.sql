-- Clans replace free-text colleges: a clan is a group such as a college, a
-- school or an office, and a player is in at most one.

DROP INDEX IF EXISTS players_college_idx;
ALTER TABLE players DROP COLUMN college_name, DROP COLUMN college_slug;

CREATE TABLE clans (
    id          TEXT PRIMARY KEY,
    -- 2 to 5 capital letters or digits.
    tag         TEXT        NOT NULL,
    name        TEXT        NOT NULL,
    -- arena.v1.ClanType; a label only.
    type        SMALLINT    NOT NULL,
    -- Anyone can join; otherwise joining needs invite_code.
    open        BOOLEAN     NOT NULL,
    invite_code TEXT        NOT NULL,
    owner_id    TEXT        NOT NULL REFERENCES players (player_id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clans_tag_idx ON clans (tag);
CREATE UNIQUE INDEX clans_name_idx ON clans (lower(name));

-- The primary key is the player: one clan each.
CREATE TABLE clan_members (
    player_id TEXT PRIMARY KEY REFERENCES players (player_id),
    clan_id   TEXT        NOT NULL REFERENCES clans (id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX clan_members_clan_idx ON clan_members (clan_id, joined_at);
