# System Design Arena

"Codeforces for system design": rated, short, competitive matches where a player's architecture is run against a fair, seeded simulator. Web + iOS + Android launch together. Solo developer, ~28 weeks, free for everyone (no payments).

**Source of truth for the plan:** the Codex Docs doc "System Design Arena — MVP Plan" — https://claude.ai/artifact/C66ZdNw2S45yRwR53KQUNX (read it via the Codex Docs connector, not by fetching the URL). This file is a summary; when they disagree, the doc wins, then update this file.

## MVP loop
queue → short match → simulator showdown → rating change → why you won or lost → rematch.

## MVP scope
- Ranked Blitz: 10-min 1v1, full design canvas, same seeded traffic and chaos for both. Desktop-only to build; mobile shows replay + "continue on desktop".
- Ranked Quick Build: 3-min, fill slots on a fixed path (Client → ? → ? → DB), touch-first, own rating.
- Ghost matching (play a recorded design near your rating), Daily Outage (2-min root-cause puzzle, streaks, share card), Weekly Showdown (Sunday, 60 min, 3 scenarios, 15-min light hacking phase).
- Elo per format; ranks Intern → Junior → SDE → Senior → Staff → Principal (plan also lists Distinguished for colours — unresolved).
- Post-match review, profile, leaderboards (global/college/friends), notifications.
- Simulator v1: 8 components (client, CDN, LB, app server, cache, SQL DB w/ replicas, NoSQL DB, queue+workers); 6 chaos events (traffic spike, node crash, DB primary failure, cache flush, hot key, slow dependency); 3 resilience settings (failover, retry w/ backoff, circuit breaker).
- Out of MVP: live real-time 1v1, full Chaos Duel, problem bank/study plans, deckbuilder, scenario creator, AI interviewer, clubs/Gym, tournaments, payments.

## Tech stack
- Mobile: Expo (React Native), Expo Router, EAS Build/Update, Expo Notifications, NativeWind.
- Public site: Astro + React islands (SEO). Game web app: React + Vite, TanStack Router/Query, React Flow canvas, PixiJS replays, Tailwind, under `/play`.
- Backend + simulator: Go. API is a modular monolith on ECS Fargate; Protobuf + Connect RPC via buf; simulator workers consume SQS; TinyGo WASM for web previews only.
- Data: PostgreSQL (Aurora Serverless v2), Valkey (leaderboards, matchmaking, rate limits, pub/sub), S3 + CloudFront.
- Other: Cognito auth, Bedrock for AI review, PostHog, Sentry + OpenTelemetry → Grafana Cloud, Terraform, GitHub Actions, region ap-south-1.

## Repo layout (planned monorepo)
```
apps/{mobile,site,play,api}   engine/{sim,worker,wasm}   proto/
packages/{core,replay,config}   content/   infra/   .github/
```
pnpm + Go workspaces, orchestrated by moon; buf for codegen.

## Hard rules
1. **Server is authoritative.** Every ranked result comes from the Go simulator on the server. Previews (WASM on web, a lightweight endpoint on mobile) are never ranked.
2. **Determinism.** Same seed + same design must give the same result. Engine changes must keep determinism tests green. No wall-clock time, map-iteration order, or unseeded randomness in `engine/`.
3. **Share logic, not UI.** Types, API client, rating maths, scenario format and replay model live in shared packages.
4. **Mobile ships in every phase**, not after web. Cut Quick Build on web first if time runs short.
5. **Scope is fixed at 28 weeks.** New ideas go to a post-launch list, not the MVP.
6. Colour is never the only status signal; respect reduced-motion.

## Design tokens
bg `#0B0D12`, surface `#13161D`, surface-2 `#1B1F28`, border `#272C37`, text `#E7E9EE`, text-muted `#9AA3B2`, accent `#8B5CF6` (hover `#7C3AED`), ok `#22C55E`, warn `#F59E0B`, fail `#EF4444`, flow `#22D3EE`. Fonts: Geist Sans for UI, Geist Mono for every number. Rank colours: Intern grey, Junior green, SDE cyan, Senior blue, Staff violet, Principal orange, Distinguished red. UI motion 150–250 ms; drama only for chaos banners, replay failure moments, victory card.

## Checkpoints
Replay playtest with 5–10 friends in week 8; fun gate in week 13 (fix match and replay before phase 3 if it fails); Quick Build test with 10 players ~week 11.

## Open decisions
Final product name/brand (open). Decided: solo, iOS+Android from one Expo codebase, free for everyone.

## Project agents and skills
Agents in `.Codex/agents/`: `sim-engineer`, `backend-engineer`, `web-engineer`, `mobile-engineer`, `content-designer`, `ux-reviewer`. Skills in `.Codex/skills/`: `arena-design-system`, `scenario-authoring`. Keep this list current when adding or removing any.

## Dev machine toolchain (checked 2026-10-30, Windows 11)
Installed: Go 1.25.4, Node v24.11.1, npm 11.6.3, git 2.43.0, Terraform v1.13.3, Python 3.12.2.
Missing: pnpm, buf, moon, TinyGo, AWS CLI, Docker, EAS CLI. TinyGo is only needed from the web-preview phase; AWS CLI and Docker are needed by the first deploy.
Shell commands in the Codex session were slow or hanging on this machine, so run long installs in the Terminal panel.

## Status
Nothing is built yet (repo has only these docs as of 2026-10-30). Update this section as phases land.
