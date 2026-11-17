# System Design Arena — MVP Plan

> Repo copy of the Claude Docs doc (rev 18, exported 2026-11-01): https://claude.ai/artifact/C66ZdNw2S45yRwR53KQUNX. The doc is the source of truth; refresh this file from it when it changes. The two embedded visuals (architecture diagram, roadmap chart) did not export; their text summaries are kept below.

## Vision and positioning

We are building the **Codeforces for system design**: a competitive, rated, sporty game where your architecture is tested against real players and a fair, seeded simulator. It ships on web and mobile together, with mobile treated as a first-class platform from day one.

- **Moat:** competition and community. Simulators already exist (ScaleDojo, System Design Sim, Server Survival); none has ratings, rated contests, head-to-head matches or a hacking phase.
- **Feel:** short matches, visible rating changes, side-by-side replays where systems survive or collapse under chaos events.
- **Target users:** software engineers with 0–5 years of experience and final-year students in India preparing for interviews or levelling up, then a global audience.
- **Working name:** System Design Arena (final name open).

**Team and pricing:** built by one developer, launched on web, iOS and Android together, and **free for everyone**: no paywall and no premium tier.

## MVP scope

The MVP proves one loop on both platforms: **queue → short match → simulator showdown → rating change → why you won or lost → rematch.**

| Feature | What it is | Web | Mobile |
|---|---|---|---|
| Ranked Arena: Blitz | 10-minute 1v1 on a full design canvas, same seeded traffic and chaos for both players | Yes | Watch, review, rematch on desktop |
| Ranked Arena: Quick Build | 3-minute ranked match: fill slots on a fixed request path (Client → ? → ? → DB) and tune settings by tapping | Yes | Yes (built for touch) |
| Ghost matching | Play against a recorded design from a player near your rating, so queues are instant | Yes | Yes |
| Daily Outage | One root-cause puzzle a day, 2 minutes, streaks, shareable result card | Yes | Yes (primary home) |
| Weekly Showdown | Sunday, 60 minutes, 3 scenarios, live standings, 15-minute light hacking phase | Compete | Standings, hacking phase, alerts |
| Rating and ranks | Elo per format (Blitz, Quick Build), ranks Intern → Junior → SDE → Senior → Staff → Principal | Yes | Yes |
| Post-match review | Side-by-side replay, the failure moment, 1–3 labelled decisions, one tip | Yes | Yes |
| Profile and leaderboards | Rating graph, streaks, best replays; global, clan and friends boards; clans (a college, school, office or community, one per player) | Yes | Yes |
| Notifications | Streak at risk, Showdown starting, you were hacked, rival passed you | Web push | Native push |

**Simulator v1:** 8 components (client, CDN, load balancer, app server, cache, SQL DB with replicas, NoSQL DB, queue with workers), 6 chaos events (traffic spike, node crash, DB primary failure, cache flush, hot key, slow dependency) and 3 resilience settings (failover, retry with backoff, circuit breaker).

**Content at launch:** 20 Blitz scenarios, 20 Quick Build scenarios, 4 Weekly Showdowns, 30 Daily Outages, about 50 seed ghost designs per format.

**Out of the MVP:** live real-time 1v1, full Chaos Duel, problem bank and study plans, deckbuilder mode, scenario creator, AI interviewer, clubs and Gym, tournaments, payments.

## Platform strategy

Web, iOS and Android launch together, but each does what it is best at. One Expo codebase builds both iOS and Android, so shipping them together costs little extra. Mobile owns the habit and the quick competitive loop; web owns deep design and search traffic.

**Mobile is prioritised in four ways:**

1. **Quick Build is designed for touch first**, then ported to web. It is a real ranked format with its own rating, not a viewer.
2. **Daily Outage, notifications and streaks are built mobile-first** because they drive daily return.
3. **Mobile ships in every phase alongside web**, not after it. Every milestone has a mobile deliverable.
4. **Deep links everywhere:** a shared replay, profile or challenge link opens the app if installed and the web page if not.

**Rules that keep two platforms manageable:**

- Share logic, not UI: types, API client, rating maths and scenario format live in shared packages; each app keeps a native feel.
- The simulator runs on the server for every ranked result, so web and mobile always agree.
- Use Expo over-the-air updates for JavaScript changes, so mobile isn't slowed by store review.
- Building a full Blitz design stays desktop-only in the MVP; on mobile it shows the replay and a "continue on desktop" link.

## Look and feel

The app looks like **mission control for a sport**: a dark, violet-accented interface borrowed from the developer tools engineers already use every day, with game energy in the moments that matter (chaos events, replays, wins).

**Inspiration from software tools**

| Tool | What we borrow | Where it shows up |
|---|---|---|
| Grafana, Datadog | Metric panels, sparklines, status colours, live graphs | Replay scoreboard, post-match review, profile stats |
| PagerDuty, incident consoles | Alert banners, severity levels, incident timelines | Chaos event announcements, Daily Outage, "you were hacked" alerts |
| VS Code, Warp terminal | Dark panels, tabs, monospace logs, a status bar | Design canvas layout, log viewer in Daily Outage |
| Linear, Raycast | Crisp UI, command palette (Cmd+K), keyboard shortcuts, fast motion | Web app navigation; add components by typing |
| Figma, Excalidraw | Canvas pan, zoom, snap, multi-select | Blitz design canvas |
| GitHub | Contribution graph, profile README feel | Streak heatmap and public profile |
| Vercel | Clean deploy-style status steps and logs | Submission pipeline: queued → simulating → scored |

**Colour**

| Role | Token | Value |
|---|---|---|
| Background | `bg` | #0B0D12 |
| Surface (cards, panels) | `surface` | #13161D |
| Raised surface | `surface-2` | #1B1F28 |
| Border | `border` | #272C37 |
| Text | `text` | #E7E9EE |
| Muted text | `text-muted` | #9AA3B2 |
| Brand accent (violet) | `accent` | #8B5CF6 (hover #7C3AED, glow at 20% opacity) |
| Healthy | `ok` | #22C55E |
| Stressed | `warn` | #F59E0B |
| Failing | `fail` | #EF4444 |
| Traffic particles | `flow` | #22D3EE |

A light theme uses the same tokens with inverted surfaces; violet and status colours stay the same.

**Rank colours** (shown on handles everywhere, like Codeforces): Intern grey · Junior green · SDE cyan · Senior blue · Staff violet · Principal orange · Distinguished red.

**Type:** Geist Sans for interface text and Geist Mono for every number (latency, QPS, rating, timers), so stats read like a terminal and digits stay aligned.

**Components and motion**

- Architecture parts are flat icons in rounded tiles, each with a small health ring that fills and changes colour under load.
- Requests are cyan particles moving along connections; they bunch up at bottlenecks and turn red when dropped.
- Panels have 1px borders and soft violet focus glows, no heavy shadows.
- Motion is fast (150–250 ms) in the interface; drama is saved for chaos banners, the failure moment in replays (slow motion, shake) and the victory card.
- Mobile adds haptics (place, chaos hit, victory) and bottom sheets; web adds Cmd+K and keyboard shortcuts.
- Colour is never the only signal: every status also has an icon and label, and reduced-motion settings are respected.

## Tech stack

Go runs both the backend and the simulator, so one language covers the server side; TypeScript covers web and mobile.

| Layer | Choice | Why |
|---|---|---|
| Mobile app | Expo (React Native), Expo Router, EAS Build and Update, Expo Notifications | One codebase for iOS and Android, OTA updates, same URLs as web for deep links |
| Public website | Astro with React islands | Best SEO and page speed for learn, scenario, outage, profile and replay pages |
| Game web app | React + Vite, TanStack Router and Query, React Flow canvas, PixiJS replays | Fast, focused app under `/play`; no SEO needed |
| UI styling | Tailwind CSS (web), NativeWind (mobile) | One styling vocabulary across platforms |
| Simulator | Go engine; server workers for ranked results; TinyGo WebAssembly for instant previews on web | One engine everywhere, deterministic and seeded |
| Backend API | Go modular monolith on ECS Fargate | Fast, cheap, strong concurrency for matchmaking and live standings |
| API contracts | Protobuf + Connect RPC, generated with buf | Typed code for Go and TypeScript from one schema, works from React Native |
| Database | PostgreSQL (Aurora Serverless v2) | Contests, submissions, hacks and rating history are relational |
| Cache and ranks | Valkey (ElastiCache) | Leaderboards (sorted sets), matchmaking, live standings, rate limits |
| Jobs | SQS + Go simulator workers | Absorbs Showdown spikes; workers scale with the queue |
| Real-time | Go WebSocket gateway + Valkey pub/sub | Live standings now, live 1v1 later |
| Files and CDN | S3 + CloudFront | Designs, replays, share images, fast across India |
| AI review | Amazon Bedrock | Explains results from structured simulator output |
| Auth | Cognito (Google, GitHub, email and phone OTP) | Cheap at scale; one session across site, app and mobile |
| Analytics and A/B tests | PostHog (web and React Native SDKs) | Funnels, retention, feature flags |
| Errors and tracing | Sentry + OpenTelemetry → Grafana Cloud | Errors on all clients, traces across API, queue, workers |
| Infra and CI/CD | Terraform, GitHub Actions, EAS, region ap-south-1 (Mumbai) | Repeatable, low latency for Indian users |
| Payments | None: the app is free | Revisit only if running costs need covering (sponsored contests, donations) |

**Mobile previews:** Quick Build previews call a lightweight server endpoint (small designs simulate in milliseconds), so the mobile app doesn't need to embed WebAssembly.

## Architecture

*(Diagram: 3 clients, 1 API, 1 simulator — not exported.)*

A ranked submission flows: client → Go API validates and queues it on SQS → a simulator worker runs it with the match seed → replay to S3, result to PostgreSQL → API updates Elo and Valkey leaderboards → WebSocket and push notify the player → Bedrock writes the review from the simulator output.

## Repository

One monorepo holds everything, so a feature that touches schema, API, simulator, web and mobile lands in one pull request.

```
arena/
├── apps/
│   ├── mobile/      Expo app (iOS, Android)
│   ├── site/        Astro public site
│   ├── play/        React + Vite game app
│   └── api/         Go API + WebSocket gateway
├── engine/
│   ├── sim/         Go simulator core
│   ├── worker/      Go worker reading jobs from SQS
│   └── wasm/        TinyGo build for web previews
├── proto/           Protobuf schemas (single source of truth)
├── packages/
│   ├── core/        Generated TS client, types, rating maths
│   ├── replay/      Replay data model shared by web and mobile
│   └── config/      Shared lint, TypeScript, Tailwind config
├── content/         Scenarios, daily outages, learn pages
├── infra/           Terraform
└── .github/         CI/CD with path filters
```

- **Tooling:** pnpm workspaces and Go workspaces, orchestrated by moon (handles TypeScript and Go in one task graph); buf for code generation.
- **CI:** path filters build only what changed; `engine/` changes run determinism tests (same seed must give the same result); `apps/mobile` triggers EAS Update or a store build.
- **Later:** a separate content repo if writers join, and a public mirror of the engine if you open-source it.

## Roadmap

The plan runs about 28 weeks for one developer. The three tracks show what each phase must deliver, not parallel people; work through each phase's engine items first, then mobile, then web.

*(Roadmap chart: 4 phases, 3 tracks, 28 weeks, solo — not exported; see the doc.)*

Two early checks protect the fun: a replay playtest with 5–10 friends in week 8, and the fun gate in week 13. If the gate fails, fix the match and replay before starting phase 3.

## Launch and growth

Growth comes from three channels: campuses, shareable results and search.

**Campuses and communities**

- Closed beta with 3–5 college coding clubs and Bengaluru tech communities, each as a clan with its own leaderboard from day one.
- A clan ranking in the Weekly Showdown (colleges, offices and communities alike), with recognition for the top clans and players.

**Shareable by default**

- Every match, Daily Outage and Showdown result produces a share card (rating, rank, replay link) for WhatsApp, LinkedIn and X.
- Short replay clips of systems collapsing under chaos for Shorts, Reels and LinkedIn.
- "Challenge a friend" links that open the app or the web, playable before sign-up.

**Search (Astro site)**

| Page type | Example URL | Search intent |
|---|---|---|
| Scenario | `/design/url-shortener` | "how to design X", with a playable level |
| Concept | `/learn/consistent-hashing` | learning a concept, with an interactive demo |
| Outage breakdown | `/outages/<incident>` | news about a real outage, then "fix it yourself" |
| Replay | `/replay/<id>` | shared links and backlinks |
| Profile | `/u/<handle>` | linked from resumes and LinkedIn |
| Clan board | `/clans/<tag>` | players searching their college's, school's or office's ranking |

Technical basics: server-rendered HTML, JSON-LD structured data, sitemaps, generated Open Graph images, fast Core Web Vitals, and Hindi learn pages later.

**App stores:** keyword-focused listing (system design, interview prep, coding game), screenshots of replays, and a prompt for a rating after a win.

## Success metrics

The beta succeeds if people replay matches, return within a week and share results. Targets are starting guesses to revisit after the first cohort.

| Question | Metric | Beta target |
|---|---|---|
| Is a match fun? | Players who start a 2nd match right after the 1st | > 50% |
| Do they come back? | D7 retention (all platforms) | > 25% |
| Is mobile pulling its weight? | Share of daily actives on mobile | > 50% |
| Is the habit forming? | Users with a 7-day Daily Outage streak | > 15% |
| Does rating matter? | New users with 5+ ranked matches in week 1 | > 30% |
| Will they share? | Shares per weekly active user | > 0.3 |
| Do notifications help? | Push opt-in rate on mobile | > 60% |

## Risks and open decisions

| Risk | Mitigation |
|---|---|
| One developer building three clients | Share logic in packages; keep mobile MVP to Quick Build, Daily Outage, replays, profile and notifications; cut Quick Build on web first if time runs short |
| Burnout or scope creep on a solo build | Fixed 28-week scope; anything new goes to a post-launch list; one rest week after each gate |
| Running costs with no revenue | Apply for AWS Activate credits; minimum-size Aurora and Valkey; scale workers to zero between contests; cache AI reviews and cap them per user per day |
| Quick Build feels too simple to be a real ranked format | Test it with 10 players around week 11 before polishing; add settings and chaos variety if matches feel samey |
| Replays aren't exciting enough | Treat the replay as the core fun moment; playtest it in week 8 before building competitive features |
| Simulator results differ between preview and ranked runs | Server is authoritative; determinism tests in CI on every engine change |
| Too few players for matches | Ghost matching and 50 seed designs per format at launch |
| A competitor adds contests | Move fast on community: ratings, clan boards, weekly events |
| App store review delays fixes | EAS Update for JavaScript changes; native builds only when needed |

**Open decisions**

- [ ] Final product name and brand
- [x] Team size: solo
- [x] iOS and Android together, from one Expo codebase
- [x] Pricing: free for everyone
