---
name: scenario-authoring
description: How to write System Design Arena scenarios (Blitz, Quick Build, Daily Outage, Weekly Showdown), Daily Outage puzzles and seed ghost designs so they work with the v1 simulator. Use when creating or editing anything in content/.
---

# Scenario authoring

## Constraints (simulator v1)
- Components: client, CDN, load balancer, app server, cache, SQL DB with replicas (every write on one primary), NoSQL DB (writes spread over replicas, not consistent), queue (drains into the databases linked after it).
- Chaos events: traffic spike, node crash, DB primary failure, cache flush, hot key, slow dependency.
- Resilience settings: failover, retry with backoff, circuit breaker.
- Traffic shapes: ramp, wave (peak at the middle), burst (quiet, then peak for a sixth of the run, then fade), plateau (climb over the first quarter, then hold).
Do not design scenarios that need anything outside these lists.

## Ranked scenarios (Blitz, Quick Build): the file
One JSON file per scenario in `content/blitz/` or `content/quick-build/`, named `<id>.json`. The folder sets the format. Unknown fields are rejected.

```json
{
  "id": "flash-sale",                 // lowercase, digits, dashes; must match the file name
  "title": "Flash sale",              // up to 40 characters
  "brief": "…",                       // what the player reads, up to 400 characters (about 30 s)
  "tier": "medium",                   // easy | medium | hard
  "slug": "flash-sale",               // optional: public page /design/<slug>
  "traffic": { "shape": "burst", "ticks": 60, "base_rps": 250, "peak_rps": 1300, "jitter_pct": 8, "write_pct": 10,
               "cdn_hit_pct": 55, "cache_hit_pct": 85,     // how cacheable the reads are; omit for the usual 55 / 80
               "strong_consistency": false },              // true for money or stock: NoSQL writes become unsafe
  "budget": 22,                       // required; every ranked scenario has a cap
  "chaos": { "pool": ["traffic_spike", "cache_flush", "hot_key", "node_crash"], "count": 2 },
  "notes": "…"                        // for authors: what a strong design looks like and why; never shown
}
```

- Ticks at most 120 and count at most 3 (previews run every scenario). Quick Build uses 60 ticks, Blitz 120.
- The match seed picks the scenario, then `count` distinct events from `pool`; when and where they hit also come from the seed, so both players face the same chaos.
- Write the brief in plain words: what the traffic does and what the requests are. Do not tell the player what to build.
- The `notes` must agree with what the balance gate finds best (run it with `-v`).
- Set the traffic's character, not just its size. `write_pct` decides whether caches, queues and NoSQL pay off; `cdn_hit_pct` and `cache_hit_pct` say how cacheable the reads are: static pages and thumbnails suit a CDN (60–75), shared product or event pages suit a cache (80–85), personal data suits neither (CDN 5–15, cache 40–60). Write the brief so a player can tell these apart. Set `strong_consistency` when the data must never be wrong (payments, ledgers, stock) and say so in the brief ("a payment must never be lost or counted twice"); NoSQL writes then cost reliability like drops. Remember one SQL primary takes 300 writes a tick whatever its replicas, so a strongly consistent scenario with more writes than that at the peak needs shards (Blitz only) or must come down. `docs/balance.md` has the tradeoff table each part follows.
- A new scenario should cover a mix the set lacks (see the archetypes in `docs/balance.md`), so the best design keeps changing.

## The balance gate
`go test arena/content/...` loads every file and plays it with a family of plausible designs on many seeds (Blitz also tries queues draining into the database, two databases side by side, and NoSQL for reads with a queue into a SQL database for writes). A scenario fails if:
- the bare design (one server, one database) holds on every seed or scores over 600;
- the best affordable design averages under 800 (too hard);
- the best beats the median affordable design by less than 150 (choices do not matter);
- fewer than 40 designs fit the budget.
`go test arena/content -run BalanceGate -v` prints each scenario's bare, median and best designs; add `ARENA_BALANCE=1` to also print the best design against each chaos event in the pool. If every event has the same winner, vary the pool or the traffic.

## The variety gate
The balance gate judges scenarios one at a time; `TestVarietyGate` judges the set per format. It solves every scenario on 8 seeds and looks at the winning design's shape (which parts, how wired). It fails if one shape wins more than 35% of the puzzles, if any part is in fewer than 10% or more than 90% of the winners, if CDNs win as often on barely cacheable traffic as on cacheable traffic, if NoSQL keeping the writes (no SQL database beside it) wins as often on strongly consistent scenarios as on the rest, or (Blitz) if a queue wins no more with heavy writes than with few. `go test arena/content -run VarietyGate -v` prints every puzzle's winner and its close rivals. When it fails, add or change scenarios to cover the missing mix; change engine numbers only as a last resort.

## Seed ghosts
Every scenario needs opponents before players exist. `content/ghosts/<format>.json` holds 12 per scenario, generated from the balance gate's design family at evenly spaced mean scores (so every rating has opponents) and rated by mean score (800 + score × 1.1, clamped to 800..1900). Never edit them by hand. After adding or changing a scenario, or changing the engine, regenerate them: `go test arena/content -run TestSeedGhosts -update`. Without `-update` the test fails when the files are stale. Loading fails if a scenario has no ghosts, or a ghost is invalid or over its scenario's budget.

## Daily Outage: the file
One JSON file per puzzle in `content/daily-outage/`, named `<id>.json`. Everyone plays the same one each day; the day turns over at midnight India time, #1 is 2026-11-16 (`content.DailyEpoch`), and the rotation runs by `number` and repeats.

```json
{
  "id": "cold-cache",
  "number": 1,                          // place in the rotation; numbers run 1..N with no gaps
  "title": "Product pages time out at peak",
  "brief": "…",                         // symptoms only, never the cause; up to 400 characters
  "tier": "easy",
  "traffic": { "shape": "plateau", "ticks": 60, "base_rps": 400, "peak_rps": 800, "jitter_pct": 5, "write_pct": 10 },
  "budget": 19,                         // what the one fix may spend up to
  "chaos": "cache_flush",               // the one event behind the outage
  "seed": 1,                            // fixes when it hits and what it hits
  "design": { "nodes": [], "edges": [], "resilience": {} },   // as in ghosts/
  "causes": ["cache_flush", "hot_key", "slow_dependency", "traffic_spike"],  // exactly 4, one the real cause
  "answer": { "part": "cache", "cause": "cache_flush" },
  "explain": "…",                       // shown after answering: what happened; never the fix, the next step
  "fix_note": "…",                      // shown after the fix: why the moves that hold work, and why a tempting one does not
  "notes": "…"                          // for authors: why the puzzle is fair
}
```

The player gets 2 minutes to say where the outage started (the part the event hit; for a traffic spike, the part that failed) and what caused it, from an incident log and the replay with the cause hidden. Then they get one fix: a replica on a part, a cache in front of a database, a load balancer in front of app servers, or a resilience setting (`content/moves.go`). Loading fails unless:
- the design holds on the seed without the event, and fails with it;
- `answer` is what the simulator says;
- at least one move that fits the budget fixes it, and no more than half of them do.

Do not tune by hand. Write drafts (any seed, empty answer) into a folder and sweep them: `ARENA_DAILY_DRAFTS=<folder> go test arena/content -run DailyAuthor -v` tries seeds 1..40 at several peak loads and prints each combination that passes, with its answer and the moves that fix it. Pick one, then write the brief and explanation to match what the simulator did. A SQL primary failure is hard to fix in one move (every write fails until failover, and a SQL database with no replica serves nothing), so database-failure puzzles use NoSQL.

## Every scenario defines
1. Title and one-paragraph brief a player can read in under 30 seconds.
2. Format: Blitz (10 min, full canvas), Quick Build (3 min, fixed path `Client → ? → ? → DB`, pick components and tune settings), Daily Outage (2 min, one root cause), or Showdown (3 scenarios in 60 min).
3. Traffic profile and chaos pool; the seed fixes the rest, identically for both players.
4. Difficulty tier.
5. Ideal solution notes.

## Quality bar
- Deterministic: re-running the same seed gives the same outcome.
- Distinguishes skill levels; avoid one-trick solutions.
- Quick Build must stay interesting with only slot choices and settings, so vary chaos.
- Each scenario that maps to a real outage or common interview problem should give a slug for its public page (`/design/<slug>` or `/outages/<incident>`).

## Launch targets
20 Blitz, 20 Quick Build, 4 Showdowns, 30 Daily Outages, about 50 seed ghost designs per format.
