CREATE TABLE matches (
    id         TEXT PRIMARY KEY,
    format     SMALLINT    NOT NULL,
    -- The uint64 seed is stored as its int64 bit pattern.
    seed       BIGINT      NOT NULL,
    scenario   JSONB       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE submissions (
    id         TEXT PRIMARY KEY,
    match_id   TEXT        NOT NULL REFERENCES matches (id),
    player_id  TEXT        NOT NULL,
    design     JSONB       NOT NULL,
    -- arena.v1.SubmissionStatus: 1 queued, 2 simulating, 3 scored, 4 failed.
    status     SMALLINT    NOT NULL,
    result     JSONB,
    error      TEXT,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX submissions_match_idx ON submissions (match_id);
-- Lets a sweeper find stale QUEUED or SIMULATING rows cheaply.
CREATE INDEX submissions_status_idx ON submissions (status, updated_at);
