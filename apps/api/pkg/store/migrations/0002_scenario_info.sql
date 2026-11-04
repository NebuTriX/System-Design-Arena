-- What the player reads about a match's scenario (arena.v1.ScenarioInfo).
-- Display only; matches created before content existed have none.
ALTER TABLE matches ADD COLUMN scenario_info JSONB;
