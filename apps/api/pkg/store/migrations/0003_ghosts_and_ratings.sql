-- Ghost matching and Elo.

-- Who a match was made for, who it is against, and when it must be submitted.
ALTER TABLE matches
    ADD COLUMN player_id TEXT,
    ADD COLUMN opponent  JSONB,
    ADD COLUMN deadline  TIMESTAMPTZ;

-- arena.v1.Unrated: 0 means the submission is rated. At most one rated
-- submission per match; the partial unique index enforces it under races.
ALTER TABLE submissions
    ADD COLUMN unrated  SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN showdown JSONB;
CREATE UNIQUE INDEX submissions_rated_once ON submissions (match_id) WHERE unrated = 0;

CREATE TABLE ghosts (
    id          TEXT PRIMARY KEY,
    format      SMALLINT    NOT NULL,
    scenario_id TEXT        NOT NULL,
    name        TEXT        NOT NULL,
    rating      INTEGER     NOT NULL,
    -- NULL for seed ghosts from content/.
    player_id   TEXT,
    design      JSONB       NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ghosts_pick_idx ON ghosts (format, rating);

CREATE TABLE ratings (
    player_id  TEXT        NOT NULL,
    format     SMALLINT    NOT NULL,
    rating     INTEGER     NOT NULL,
    games      INTEGER     NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, format)
);
