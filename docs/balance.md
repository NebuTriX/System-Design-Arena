# Balance

How the simulator stays a game with more than one answer. The rule behind all
of it: **no part is better on every axis.** Every part has a situation it suits
and one where it is wasted money, for a reason a real engineer would recognise.
Playing well means reading the brief and picking the parts that suit it, which
is also the skill the game teaches.

Numbers live in `engine/sim/kinds.go` (prices, capacity, latency, hit rates,
which parts write on one primary) and in each scenario file (`content/`). This
page is the intent the numbers serve; when they disagree, fix the numbers.

The rules should also be true to life, because the game teaches system design:
a rule that makes a good game but the wrong lesson is a bug. The three rules
behind the database choices:

- **SQL writes on one primary.** Replicas add read capacity, never write
  capacity. To take more writes, shard (two SQL databases side by side, each
  with its own primary) or smooth them with a queue.
- **NoSQL spreads reads and writes over its replicas but is not consistent.**
  In a scenario marked `strong_consistency` (money, stock), every write it takes
  is unsafe and costs reliability like a dropped request.
- **A queue defers writes; it does not make them disappear.** It answers the
  caller at once and holds the writes until a database behind it has spare
  capacity. Writes still queued when the run ends were never stored and count
  against reliability.

## The tradeoff table

| Part | Price | Suits | Wasted or hurt when |
|---|---|---|---|
| CDN | 6 | Static, cacheable reads (thumbnails, launch pages): answers most reads at the edge | Personal data (the scenario's `cdn_hit_pct` is low) and write-heavy traffic: CDNs answer only reads |
| Load balancer | 1 | Three or more app servers: without one each extra server adds only 70% | One or two app servers |
| App server | 2 | Everything passes through it; replicas carry the peak | Crashes take half the replicas; spare capacity is the only defence |
| Cache | 4 | Repeated reads of shared data (`cache_hit_pct` high) | Write-heavy traffic, cache flushes (a cold cache sends everything on), and caches behind a CDN see only what the CDN missed |
| SQL database | 3 | Data that must be right (`strong_consistency`); cheap reads with replicas, which keep serving reads when the primary fails | Write volume: every write goes to one primary (300 a tick), whatever the replicas; writes fail until failover; a SQL database with no replica is dark |
| NoSQL database | 5 | Volume: reads and writes spread over replicas (600 each, 8 ms); losing a node costs half the replicas, not the database | Money and stock: under strong consistency its writes are unsafe; hot keys pin all traffic to one replica |
| Queue | 3 | Write bursts: answers writes at once and lets the database behind it catch up; holds writes while that database is down | Steady writes faster than the database can store them (the backlog left at the end is lost); read-heavy traffic; a queue with no database behind it |
| Failover | 2 | Database failures and crashes end in three seconds | Scenarios with no back-end chaos |
| Retry with backoff | 1 | Brief overloads: dropped requests come back later | Long outages: retries pile on top of the load |
| Circuit breaker | 1 | Forked designs: fails fast so callers are not stalled | Straight chains, where there is nothing else to send traffic to |

## What a scenario controls

Most variety comes from content, because adding a scenario is cheap and
changing engine rules is not. A scenario sets:

- **Traffic size and shape** (`base_rps`, `peak_rps`, `shape`): how much capacity is needed and when.
- **Write share** (`write_pct`): caches and CDNs get worse as it rises; one SQL primary runs out of room, so NoSQL, shards and queues get better.
- **Consistency** (`strong_consistency`): data that must never be wrong (money, stock). NoSQL writes become unsafe, so the writes belong in SQL.
- **Cacheability** (`cdn_hit_pct`, `cache_hit_pct`): how much of the read traffic the edge and the cache can answer (under strong consistency, how much is safe to answer from a copy).
- **Budget**: how many of the above a player can afford. Budget is a sharp lever: one unit can decide whether NoSQL fits.
- **Chaos pool**: which failures to prepare for. Database failures favour NoSQL or SQL with replicas and failover; hot keys punish NoSQL and reward caches; cache flushes punish leaning on a cache alone.

### Archetypes

Every format's pool should cover all of these, so the best design keeps
changing:

| Archetype | Mix | Tends to reward | Current scenarios |
|---|---|---|---|
| Static launch | read-heavy, very cacheable | CDN, small database | video-catalog, viral-post, launch-day, sale-catalogue |
| Shared hot pages | read-heavy, cacheable by a cache | cache, spare app capacity | flash-sale, ticket-drop |
| Money | strongly consistent writes | SQL (sharded when one primary is not enough), a queue to smooth writes | ledger, checkout, sale-checkout |
| Write-heavy | most requests write, consistency not critical | NoSQL with a queue in front | chat, sale-orders |
| Spiky | bursts or waves on top of the peak | headroom over exact sizing | flash-sale, ticket-drop |
| Failure-prone | back-end chaos | replicas and failover | ledger, launch-day |
| Budget squeeze | tight cap | picking the one part that matters | (none yet) |

Quick Build has only one strongly consistent scenario (ledger) and no queues,
so its consistency check rests on ledger; the next Quick Build scenarios should
add a write-heavy one that need not be consistent, and a budget squeeze.

## How it is checked

- **Balance gate** (`TestBalanceGate`): each scenario on its own. The bare design fails, the best reaches 800, and the best beats the median by 150.
- **Variety gate** (`TestVarietyGate`): the scenario set per format. No design shape wins more than 35% of puzzles; every part is in 10–90% of winners; CDNs win less on barely cacheable traffic; NoSQL keeps the writes less often where data must be consistent; in Blitz, queues win more with heavy writes. Run with `-v` for every puzzle's winner and close rivals.
- **Daily Outage loading**: each puzzle's answer and fixes are what the simulator says.

All of these run in `go test arena/content/...`.

## Changing the balance

1. Change content first: a new scenario, a different mix, a budget.
2. Change prices next. Prices move the tipping point between two parts but cannot make one suit a situation; if one part beats another on every axis, no price fixes it.
3. Change rules last, and only to add a tradeoff from the table above. Every rule change regenerates the goldens (`go test arena/engine/sim -run 'Golden|Pinned' -update`), the seed ghosts (`go test arena/content -run TestSeedGhosts -update`) and needs `moon run wasm:check`.

After launch, add the live view: pick rate and win rate per part and per shape
from real games, and patch when one shape takes over. A rules change also
changes what an old seed produces, so results must record the rules version
they were played under before the first post-launch patch.

## History

- 2026-11-29: NoSQL beat SQL on capacity, latency and failures for one extra
  unit, and CDNs and caches answered the same share of reads in every
  scenario, so NoSQL with a CDN and a cache won almost everywhere (SQL was in
  12–21% of winning designs, CDNs in 84–87%). Fixed by tracking writes through
  the graph (caches answer only reads; queues take every write), a double
  write cost for NoSQL, SQL replicas serving reads while the primary is down,
  per-scenario cacheability, and new prices (CDN 6, cache 4, NoSQL 5). After:
  SQL is in 46–53% of winners, CDNs win 0% on barely cacheable traffic and
  79–100% on cacheable traffic, and no shape wins more than 18% of puzzles.
- 2026-11-29 (later): three rules taught the wrong lesson. NoSQL paid double
  for writes and SQL replicas added write capacity (real systems are the other
  way round); consistency was free; and a queue counted writes as stored the
  moment it took them. Now SQL writes on one primary, NoSQL writes are unsafe
  under `strong_consistency` (ledger, checkout, sale-checkout), and queues
  drain into the databases behind them, with the end-of-run backlog lost.
  Write-heavy scenarios were retuned (ledger peak 550 and 30% writes, chat
  budget 34, checkout and sale-checkout peak 1200 and budget 34).
