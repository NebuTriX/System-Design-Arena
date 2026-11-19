-- Weekly Showdown: entries (designs submitted to a showdown's scenarios) and
-- hacks (one extra chaos event thrown at another player's entry).

CREATE TABLE showdown_entries (
    id           TEXT PRIMARY KEY,
    -- The showdown's Sunday, YYYY-MM-DD.
    showdown_id  TEXT        NOT NULL,
    -- 0, 1 or 2.
    scenario     SMALLINT    NOT NULL,
    player_id    TEXT        NOT NULL,
    design       JSONB       NOT NULL,
    -- arena.v1.SubmissionStatus.
    status       SMALLINT    NOT NULL,
    result       JSONB,
    error        TEXT        NOT NULL DEFAULT '',
    -- From result, for standings: its score and whether the design held.
    score        INTEGER,
    held         BOOLEAN,
    -- Set when a hack landed on the entry; hacked_score then counts.
    hacked_by    TEXT,
    hacked_score INTEGER,
    created_at   TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The counted entry per player and scenario is the newest scored one.
CREATE INDEX showdown_entries_player_idx ON showdown_entries (showdown_id, player_id, scenario, created_at DESC);

CREATE TABLE showdown_hacks (
    id          TEXT PRIMARY KEY,
    showdown_id TEXT        NOT NULL,
    entry_id    TEXT        NOT NULL REFERENCES showdown_entries (id),
    scenario    SMALLINT    NOT NULL,
    hacker_id   TEXT        NOT NULL,
    target_id   TEXT        NOT NULL,
    -- arena.v1.ChaosKind.
    chaos       SMALLINT    NOT NULL,
    -- arena.v1.HackOutcome.
    outcome     SMALLINT    NOT NULL,
    result      JSONB,
    created_at  TIMESTAMPTZ NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One hack per hacker per entry.
CREATE UNIQUE INDEX showdown_hacks_once_idx ON showdown_hacks (entry_id, hacker_id);
CREATE INDEX showdown_hacks_hacker_idx ON showdown_hacks (showdown_id, hacker_id, created_at DESC);
CREATE INDEX showdown_hacks_target_idx ON showdown_hacks (showdown_id, target_id, created_at DESC);
