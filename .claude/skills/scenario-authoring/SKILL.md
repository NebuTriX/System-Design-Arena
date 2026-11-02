---
name: scenario-authoring
description: How to write System Design Arena scenarios (Blitz, Quick Build, Daily Outage, Weekly Showdown) and seed ghost designs so they work with the v1 simulator. Use when creating or editing anything in content/.
---

# Scenario authoring

## Constraints (simulator v1)
- Components: client, CDN, load balancer, app server, cache, SQL DB with replicas, NoSQL DB, queue with workers.
- Chaos events: traffic spike, node crash, DB primary failure, cache flush, hot key, slow dependency.
- Resilience settings: failover, retry with backoff, circuit breaker.
Do not design scenarios that need anything outside these lists.

## Every scenario defines
1. Title and one-paragraph brief a player can read in under 30 seconds.
2. Format: Blitz (10 min, full canvas), Quick Build (3 min, fixed path `Client → ? → ? → DB`, pick components and tune settings), Daily Outage (2 min, one root cause), or Showdown (3 scenarios in 60 min).
3. Seed, traffic profile and chaos schedule, identical for both players.
4. Scoring criteria and difficulty tier.
5. Ideal solution notes and the 1–3 decisions the post-match review should label.

## Quality bar
- Deterministic: re-running the same seed gives the same outcome.
- Distinguishes skill levels; avoid one-trick solutions.
- Quick Build must stay interesting with only slot choices and settings, so vary chaos.
- Each scenario that maps to a real outage or common interview problem should give a slug for its public page (`/design/<slug>` or `/outages/<incident>`).

## Launch targets
20 Blitz, 20 Quick Build, 4 Showdowns, 30 Daily Outages, about 50 seed ghost designs per format.
