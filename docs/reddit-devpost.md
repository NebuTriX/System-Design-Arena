# Hold the Line: Devpost entry and demo video (draft)

Fill in the links once the app is uploaded and installed. Check the copy against the hackathon's rules before submitting.

## Links
- App: https://developers.reddit.com/apps/hold-the-line-game *(check after `devvit upload`)*
- Demo subreddit: r/… *(public, fewer than 200 members)*
- Demo video: …
- Code: …

## Tagline
One system, one day, everyone: build an architecture that survives today's outage.

## Inspiration
Every engineer has a story about the day the site went down: a sale, a launch, a viral post, a database that picked the worst moment to fail. We wanted a daily puzzle where you live through that day, with a real simulator, a real score and a reason why you won or lost. It's short enough to play over coffee and deep enough that the best design changes every day.

## What it does
- A new post every day at 00:00 UTC with a system under pressure: a traffic curve, how many requests are writes, a budget and the chaos it will face.
- You drag real parts onto a board: CDN, load balancer, app servers, cache, SQL or NoSQL with replicas, and failover, retry and circuit-breaker shields.
- The server runs a deterministic simulator on the day's seed. You watch the replay (traffic flowing, chaos banners, the first part to break) and get a score out of 1000 with plain-language reasons.
- Three attempts a day, and your best one counts. Par, the best possible score, is revealed after your last attempt.
- Reddit-native: a spoiler-free result posted as a comment, today's board, longest-streak board, streak flair at 3, 7 and 30 days, and each new post pins yesterday's top three designs.
- The feed card plays today's plainest design going down, which is the hook: "This setup goes down at second 25. Can you hold it?"

## How we built it
- **Devvit Web:** a React and Tailwind webview (an inline feed card and an expanded game) and a Hono server on Devvit's Node runtime, with Redis for runs, boards and streaks and the scheduler for the daily post.
- **The simulator runs on Reddit's server.** It is our Go system-design simulator, compiled with TinyGo to WebAssembly and run through `node:wasi` inside the Devvit server. It uses integer maths and a seeded RNG, so the same design and seed give the same result on any machine, and a parity test checks the WebAssembly build against native Go. The client sends only the design, so scores cannot be forged.
- **Daily content:** a Go generator builds the calendar. It scores every possible design for each day to find par, and it rejects badly balanced days: the bare design must fail, par must reach 800, and the median must sit well below par.
- **Trade-offs:** the rules make every part a real choice. A CDN depends on how cacheable the traffic is. SQL writes go through one primary. NoSQL writes are unsafe on strong-consistency days. Retries can turn into a storm, and a missing load balancer wastes servers. Variety tests check that no single design wins most days.
- Shared TypeScript packages turn the simulator's review codes into the "why" text, and Protobuf types describe every message between the webview and the server.

## Challenges
- Running a real simulator inside Devvit: we probed the runtime first (Node 24 with WebAssembly and WASI), then wrote a small, deterministic WASI shim.
- Keeping the day fair and unsolvable by brute force: three attempts against more than 2,000 designs, with par hidden until the end.
- Fitting a builder, a replay and a result on a phone screen inside a post.

## Accomplishments
- The authoritative simulator runs server-side on Reddit, with the same results as our native engine.
- Every score comes with a reason, in plain language.
- 45 days of balanced content with par computed exactly.

## What we learned
Daily games live or die on the first ten seconds, so the feed card shows a system failing before you even tap. And a score means little without a "why".

## What's next
More scenarios and chaos, a free-form canvas, "Break It" (attack yesterday's winning designs), and 1v1 ghost matches.

## Built with
Devvit Web, React, Tailwind, Hono, Redis, Go, TinyGo, WebAssembly (WASI), Protobuf (buf, protobuf-es), Vite, Vitest.

## Note for judges
Hold the Line is a Reddit-native port of our own work (the System Design Arena simulator), built for Reddit during the hackathon period.

---

## Demo video (60–90 s shot list)
1. **0–8 s:** the feed card in the subreddit. The plain design goes down on loop. "This setup goes down at second 25. Can you hold it?"
2. **8–20 s:** tap in. Today's system: the traffic curve, the chaos chips, then open the brief.
3. **20–40 s:** build on a phone. Drag a CDN, a load balancer and app servers. The budget bar fills. Tap Hold the Line.
4. **40–55 s:** the replay: traffic flows, a chaos banner appears, a tile turns red. Then the result: the score counts up, "beats 72%", and three reasons.
5. **55–70 s:** the second attempt fixes the reason and scores higher. Par is revealed after the third.
6. **70–85 s:** the Reddit layer: share as a comment (squares, no spoilers), the boards, streak flair, and the pinned "Yesterday" comment with the top three designs.
7. **End card:** "Hold the Line. A new system every day at 00:00 UTC."
