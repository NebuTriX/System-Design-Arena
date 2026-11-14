-- Daily Outage plays: one row per player per day (YYYY-MM-DD, India time).
CREATE TABLE daily_plays (
    player_id    TEXT        NOT NULL,
    day          DATE        NOT NULL,
    opened_at    TIMESTAMPTZ NOT NULL,
    -- arena.v1.Diagnosis as protojson; NULL until the player answers.
    diagnosis    JSONB,
    -- Both diagnosis steps right; drives the solved count.
    solved       BOOLEAN     NOT NULL DEFAULT false,
    diagnosed_at TIMESTAMPTZ,
    -- NULL until the player tries their one fix.
    fix_move     TEXT,
    fix_held     BOOLEAN,
    fixed_at     TIMESTAMPTZ,
    PRIMARY KEY (player_id, day)
);
