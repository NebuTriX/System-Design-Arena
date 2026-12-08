# Hold the Line: Devpost entry and demo video (draft)

Fill in the links once the app is uploaded and installed. Check the copy against the hackathon's rules before submitting.

## Links
- App: https://developers.reddit.com/apps/hold-the-line-game *(check after `devvit upload`)*
- Demo subreddit: https://www.reddit.com/r/HoldTheLineDaily/ *(public, fewer than 200 members)*
- Demo video: https://youtu.be/nW0kMPV7Uk8 *(1:18, with voiceover)*
- Code: https://github.com/NebuTriX/System-Design-Arena/tree/reddit/apps/reddit *(the repository must be public, or share access as the rules ask)*

## Tagline
One system, one day, everyone: build an architecture that survives today's outage.

## Inspiration
Every engineer has a story about the day the site went down: a sale, a launch, a viral post, a database that picked the worst moment to fail. We wanted a daily puzzle where you live through that day, with a real simulator, a real score and a reason why you won or lost. It's short enough to play over coffee and deep enough that the best design changes every day.

## What it does
- A new post every day at 00:00 UTC with a system under pressure: a short story (a viral post, a ticket drop, exam results), a traffic curve, how many requests are writes, a budget and the chaos it will face.
- The feed card shows the day's problem and plays the plainest design going down on loop, which is the hook: "This setup goes down at second 2. Can you hold it?"
- You drag real parts onto a board: CDN, load balancer, app servers, cache, SQL or NoSQL with replicas, and failover, retry and circuit-breaker shields. A budget bar keeps every part a trade-off, and the full problem, traffic and what each chaos event does are one tap away under "Challenge".
- The server runs a deterministic simulator on the day's seed. You watch the replay (traffic flowing, chaos banners, the first part to break) and get a score out of 1000 with plain-language reasons and a tip.
- Three attempts a day, and your best one counts. A one-line coach tells you where your last attempt broke and which part helps there. Par, the best possible score, is revealed after your last attempt.
- Reddit-native: a spoiler-free result posted as a comment (one square per attempt), today's board, a longest-streak board, streak flair at 3, 7 and 30 days, and each new post pins yesterday's top three designs.
- Every old post stays playable: it shows that day's winners and par, and lets anyone practise that day's system, unranked, as many times as they like.

## How we built it
- **Devvit Web:** a React and Tailwind webview (an inline feed card and an expanded game) and a Hono server on Devvit's Node runtime, with Redis for runs, boards and streaks and the scheduler for the daily post.
- **The simulator runs on Reddit's server.** It is our Go system-design simulator, compiled with TinyGo to WebAssembly and run through `node:wasi` inside the Devvit server. It uses integer maths and a seeded RNG, so the same design and seed give the same result on any machine, and a parity test checks the WebAssembly build against native Go. The client sends only the design, so scores cannot be forged.
- **Daily content:** 11 hand-written scenarios, and a Go generator builds the calendar from them. It scores every possible design for each day to find par, and it rejects badly balanced days: the bare design must fail, par must reach 800, and the median must sit well below par.
- **Trade-offs:** the rules make every part a real choice. A CDN depends on how cacheable the traffic is. SQL writes go through one primary. NoSQL writes are unsafe on strong-consistency days. Retries can turn into a storm, and a missing load balancer wastes servers. Variety tests check that no single design wins most days.
- Shared TypeScript packages turn the simulator's review codes into the "why" text, and Protobuf types describe every message between the webview and the server.

## Challenges
- Running a real simulator inside Devvit: we probed the runtime first (Node 24 with WebAssembly and WASI), then wrote a small, deterministic WASI shim.
- Keeping the day fair and unsolvable by brute force: three attempts against more than 2,000 designs, with par hidden until the end.
- Fitting a builder, a replay and a result on a phone screen inside a post: the board sizes itself to the room between the title and a pinned parts tray, and everything secondary lives behind "?".
- Making a daily game robust: a post job that retries every 15 minutes and claims the day atomically, ties that share a rank, and a run sent across midnight that is honestly marked as practice.

## Accomplishments
- The authoritative simulator runs server-side on Reddit, with the same results as our native engine.
- Every score comes with a reason, in plain language.
- 45 days of balanced content with par computed exactly, and every past day kept as a practice puzzle.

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
Record at phone size (a phone, or desktop Chrome at about 390 px wide). Use a fresh account or `?as=` locally so the how-to-play tips and the coach note show.

1. **0–8 s:** the feed card in the subreddit: today's title and problem, the chaos, and the plain design going down on loop. "This setup goes down at second N. Can you hold it?"
2. **8–18 s:** tap Hold the line. Tap Challenge beside "?": the full problem, the traffic curve and what each chaos event does. Tap Got it.
3. **18–35 s:** build. The coach line says where the plain setup breaks and the suggested part glows in the tray. Drag it in, add a load balancer and app servers; the budget bar fills. Tap Hold the line.
4. **35–50 s:** the replay: traffic flows, a chaos banner appears, a part turns red. Then the result: the score counts up, rank and "beats X%", the reason and a tip.
5. **50–62 s:** "Tweak and try again". The coach now points at where that run broke; fix it and score higher (ideally hold: the green banner). Par shows after the third attempt.
6. **62–78 s:** the Reddit layer: Share posts the squares as a comment, today's board and the streaks board, and the pinned "Yesterday" comment with the top three designs.
7. **78–85 s:** scroll to an older post: its own day closed, with winners and par, and "Practise it".
8. **End card:** "Hold the Line. A new system every day at 00:00 UTC."
