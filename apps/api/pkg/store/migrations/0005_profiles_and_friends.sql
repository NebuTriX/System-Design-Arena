-- Profiles, rating history, best runs and friends.

-- A player who has claimed a handle. Players who never claimed one have no row.
CREATE TABLE players (
    player_id    TEXT PRIMARY KEY,
    handle       TEXT        NOT NULL,
    college_name TEXT,
    college_slug TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Handles are unique ignoring case.
CREATE UNIQUE INDEX players_handle_idx ON players (lower(handle));
CREATE INDEX players_college_idx ON players (college_slug);

-- A player's rating after each rated game, for the rating graph.
CREATE TABLE rating_history (
    submission_id TEXT PRIMARY KEY REFERENCES submissions (id),
    player_id     TEXT        NOT NULL,
    format        SMALLINT    NOT NULL,
    rating        INTEGER     NOT NULL,
    played_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rating_history_player_idx ON rating_history (player_id, played_at);

-- The score of a scored submission, for best runs; NULL until scored.
ALTER TABLE submissions ADD COLUMN score INTEGER;
UPDATE submissions SET score = (result -> 'summary' ->> 'score')::INTEGER WHERE result IS NOT NULL;
CREATE INDEX submissions_best_idx ON submissions (player_id, score DESC) WHERE unrated = 0 AND score IS NOT NULL;

-- A friend request waiting for an answer.
CREATE TABLE friend_requests (
    from_id    TEXT        NOT NULL,
    to_id      TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (from_id, to_id)
);
CREATE INDEX friend_requests_to_idx ON friend_requests (to_id);

-- A friendship, stored once with the smaller player ID first.
CREATE TABLE friends (
    a          TEXT        NOT NULL,
    b          TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (a, b),
    CHECK (a < b)
);
CREATE INDEX friends_b_idx ON friends (b);
