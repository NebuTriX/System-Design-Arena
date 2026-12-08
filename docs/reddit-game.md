# Hold the Line: Reddit Game of the Day plan

Entry for Reddit's Game of the Day hackathon (Devvit Web). Deadline **Tue 8 Dec 2026, 18:00 PT = Wed 9 Dec, 07:30 IST**. Judging 9-16 Dec, so daily content must run to at least 17 Dec.
Lives on the `reddit` branch in the `arena-reddit` worktree; `main` and the MVP plan stay untouched.

## Goal
A daily System Design Arena game native to Reddit that wins on the four criteria (delightful UX, polish, Reddit-y, daily content) and grows r/system_design_arena as the community for the real product.

## What the probe proved (26 Nov)
Devvit's server is Node v24.22.1 on Linux with WebAssembly and `node:wasi`. A WASM module ran 1M iterations in 2.8 ms cold and 1.1 ms warm, and instances stay warm between requests. So **the real Go simulator can run authoritatively on Reddit's server**: no precomputed results and no external API.

## The game
**One system, one day, everyone.** Each day at 00:00 UTC a new post appears: a scenario (brief, traffic curve, budget, the chaos you will face). You fill the Quick Build slots (CDN, load balancer, app replicas, cache, SQL or NoSQL with replicas, failover, retry, circuit breaker) inside the budget and press **Hold the Line**. The server runs the simulator on the day's seed, and you watch the replay (traffic flowing, chaos banners, the failure moment). Then you see your score, where it ranks in the subreddit's spread, and three plain-language reasons why.

- **3 attempts a day, best one counts** (dots show attempts left). Enough to learn and improve; too few to brute-force 2,304 designs.
- **Par:** every day's full design space is scored offline, so after your last attempt you see par (the best possible score) and how close you got.
- **Tomorrow's post** reveals yesterday's top three designs with a short note on why they held.
- **Streaks:** days played in a row. Milestones (3, 7, 30) set user flair such as "🔥 7-day on-call".
- **Community:** a spoiler-free result card to share as a comment (score bar plus chaos survived, no design shown), and a per-day leaderboard plus an all-time streak board.
- **Feed (inline) view:** today's title, number, traffic sparkline, chaos icons, players so far, your streak and a Play button. Fits the feed card with no scrolling.
- **Look:** Arena tokens (dark surface, violet accent, flow cyan), Geist Sans and Geist Mono, part icons, health rings, particles. Motion follows the design system; reduced motion is respected. Colour is never the only signal.

## Architecture
```
apps/reddit (Devvit Web: React + Vite client, Hono server, Redis, scheduler)
  client   splash.html (inline feed card)  game.html (builder, replay, result)
  server   /api/today  /api/run  /api/board  /internal/cron/daily  /internal/menu/*
  shared   wasi.ts (deterministic WASI shim from the probe)  sim.wasm (embedded)
engine/wasm  TinyGo build: stdin = {scenario, design, seed}, stdout = compact result JSON
content/     daily calendar (date -> scenario + seed), par computed by an exhaustive sweep
packages/*   @arena/core (slots, review text, labels, icons, traffic style), @arena/config tokens
```
- **Authority:** the client sends slots only. The server builds the design, checks the budget and attempt count, runs the simulator and stores the result. The client never computes a score.
- **Determinism:** same day, same design, same result for everyone. A parity test checks WASM against native Go on golden designs.
- **Redis keys:** `day:{n}:scenario`, `day:{n}:scores` (zset), `day:{n}:hist` (score buckets), `day:{n}:best` (hash user -> best run), `user:{id}` (hash: streak, last day, best), `streaks` (zset).
- **Content:** a Go command writes `content/reddit/days.json` with the scenario, seed and chaos for each day plus par, top designs and the score spread. It fails if a day is badly balanced (bare design must fail, par ≥ 800, median far enough below par). The server only reads it.

## Schedule (12 days)
| Dates | Work | Done when |
|---|---|---|
| 26-27 Nov | Fix the Go hang. Give engine/wasm JSON in/out. Parity test against native. Probe the real simulator on Reddit. Scaffold `apps/reddit` in the pnpm workspace with tokens and fonts. | Real simulator gives the native fingerprint on Reddit's server |
| 28-30 Nov | Server: today, run (attempts, budget, scoring), streaks, histogram, boards. Daily cron post. Content command with par and balance checks; first 25 days. | A full day plays end to end through the API in playtest |
| 1-4 Dec | Client: feed card, slot builder with budget meter, replay (SVG chain diagram, particles, chaos banners), result card (score count-up, percentile, review, attempts, par). Mobile first, fits the viewport. | A friend can play a day on a phone without help |
| 5-6 Dec | Reddit layer: flair milestones, share-as-comment, top-3 reveal on the next post, leaderboards, first-visit hints. | Two accounts see each other on the boards |
| 7-8 Dec | Playtest with 5-10 people and fix. `devvit upload`, install in the public demo sub (<200 members), README, 1-2 min video, Devpost entry (port of our own IP, built in the period). | Submitted by 8 Dec, 12:00 PT, with a buffer |

**Clash:** the Google Buildathon finale is on 2 Dec in Bengaluru. Plan that day as lost.

## Open checks (verify early, do not assume)
1. TinyGo `encoding/json` size and speed for the result payload. Fallback: a hand-written compact encoder.
2. Whether `reddit.setUserFlair` works for the app installed by a mod, and the rules for posting a comment as the user (`runAs: 'USER'` needs user-action approval). Fallback: copy to clipboard plus open the comment box.
3. Devvit Rules on linking off-platform: keep only a quiet "by System Design Arena" credit and a "join r/system_design_arena" prompt. Ask in r/Devvit before adding any external link.
4. Scheduler cron in UTC, and whether `submitCustomPost` from a scheduled job can pin or sticky the post.

## Status (30 Nov)
Built and tested locally (`pnpm --filter @arena/reddit local`, then http://localhost:5174/game.html; `?as=<name>` switches player, `?shift=-1` plays yesterday):
- daily loop (builder, replay, result, review, attempts, par), the server rules on Redis and the WASI simulator;
- the daily post (pinned), the mod menu item and the install trigger;
- the Reddit layer: share as a comment, today's board and the longest-streak board, streak flair at 3/7/30 days, first-visit hints (`?` reopens them), and yesterday's top three plus par (an in-game card, plus a pinned comment on each new post).

Store details: `hold:longest` (zset of best streaks), `hold:reveals` (hash of day number → yesterday's reveal, computed once).

Never run on Reddit yet. In the first `devvit playtest`, check:
- `setUserFlair` from the app account. A refusal is logged and the result says the flair was not set.
- Sharing a comment with `runAs: 'USER'` under the default `scope: "user"`.
- `post.sticky(1)` and `comment.distinguish(true)` from the scheduled job. Each is best-effort and logged.

Submission copy and the video shot list are in `docs/reddit-devpost.md`; the app listing is `apps/reddit/README.md`.

The calendar cycles eleven Quick Build scenarios (budgets 16 to 28), so the judging days 9-16 Dec (#13-#20) show eight different systems. Every day's par design holds to the end, and at least three designs do (`holdHeldMin` in `content/hold.go`).

## Out of scope for the hackathon
Free-form canvas, Break It (hacking yesterday's winners), ghost 1v1s, AI review. All are candidates after 8 Dec, now that we know the simulator runs on Reddit.
