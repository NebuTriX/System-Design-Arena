-- Push notifications: each player's devices, which kinds they turned off, and a
-- record of what was sent so a notification goes out once however many API
-- instances or retries try.

CREATE TABLE push_devices (
    -- The Expo push token or the web push endpoint.
    address    TEXT PRIMARY KEY,
    player_id  TEXT        NOT NULL,
    -- arena.v1.DeviceKind.
    kind       SMALLINT    NOT NULL,
    -- Web push only: the subscription's keys.
    p256dh     TEXT        NOT NULL DEFAULT '',
    auth       TEXT        NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_player_idx ON push_devices (player_id);

-- Only kinds a player switched off are stored; everything else is on.
CREATE TABLE notification_prefs (
    player_id TEXT     NOT NULL,
    -- arena.v1.NotificationKind.
    kind      SMALLINT NOT NULL,
    enabled   BOOLEAN  NOT NULL,
    PRIMARY KEY (player_id, kind)
);

CREATE TABLE notifications_sent (
    player_id TEXT        NOT NULL,
    kind      SMALLINT    NOT NULL,
    -- What it was about, e.g. the day or the hack's ID.
    key       TEXT        NOT NULL,
    sent_at   TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (player_id, kind, key)
);
