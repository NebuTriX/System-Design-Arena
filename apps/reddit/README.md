# Hold the Line

**One system. One day. Everyone.**

Every day at 00:00 UTC a new post goes up with a system under pressure: a traffic curve, a budget and the chaos it will face (a traffic spike, a crashed server, a database failure, a flushed cache...). You build the system out of real parts and press **Hold the Line**. A real simulator runs your design against that day's traffic and chaos, and you watch it play out: traffic flows through your parts, chaos hits, and the part that breaks first turns red.

Then you get your score out of 1000, where it ranks in the thread, and plain-language reasons why it held or went down.

## How to play
1. **Read today's system.** The card shows the traffic climbing to its peak, how many requests are writes, and the chaos to come. Tap **brief** for the story and what each kind of chaos does.
2. **Build inside the budget.** Drag parts from the tray onto the board, or tap them: a CDN, a load balancer, app servers, a cache, a SQL or NoSQL database with replicas, and three shields (failover, retry with backoff, circuit breaker). Every part has a price, and the bar shows what is left.
3. **Hold the line.** You get **three attempts a day** and your best one counts. After your last attempt you see **par**, the best score any design can reach that day.

Scores add up reliability (700), speed (200) and thrift (100, the budget you did not spend).

## The daily loop
- **Same day for everyone:** same traffic, same chaos, same timing. The simulator is deterministic, so the same design always gets the same score.
- **Streaks:** play on consecutive days to build a streak. At 3, 7 and 30 days you get a subreddit flair ("🔥 7-day on-call").
- **Boards:** today's top scores and the longest streaks of all time.
- **Share without spoilers:** post your day as a comment. It shows your score, a square per attempt (🟢🟡🔴) and your streak, never your design.
- **Yesterday's best:** each new post pins a comment with yesterday's top three, and in the game you can open each of their designs and par's.

## Trade-offs that matter
The simulator is built so that no part is always right:
- A CDN only helps when the traffic is cacheable, and caches and CDNs never answer writes.
- SQL sends every write to one primary, so replicas add read capacity but not write capacity.
- NoSQL spreads writes, but on days whose data must be exact (such as a payments ledger) its writes count as unsafe.
- Retries help with blips and make an overload worse. A circuit breaker fails fast and protects the callers.
- Without a load balancer, extra app servers share traffic unevenly.

## For moderators
Install the app and it creates today's post. After that a new post goes up every day at 00:01 UTC, pinned, with yesterday's results in a pinned comment. If a post is ever missing, use **Post today's Hold the Line** from the subreddit menu. Boards are per subreddit.

## How it is built
Devvit Web: a React webview (the feed card and the game) and a Hono server with Redis. The simulator is written in Go and compiled to WebAssembly, and it runs on the app's server, so scores cannot be faked from the browser. The client only sends the design. Every day's par is worked out offline by scoring every possible design.

Made by the team behind System Design Arena.
