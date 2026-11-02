---
name: arena-design-system
description: System Design Arena visual language: dark violet "mission control for a sport" tokens, rank colours, typography, component and motion rules. Use when building or reviewing any UI on web or mobile.
---

# Arena design system

Feel: mission control for a sport. Dark interface borrowed from Grafana, PagerDuty, VS Code, Linear and Figma, with game energy at chaos events, replays and wins.

## Tokens
| Token | Value |
|---|---|
| bg | #0B0D12 |
| surface | #13161D |
| surface-2 | #1B1F28 |
| border | #272C37 |
| text | #E7E9EE |
| text-muted | #9AA3B2 |
| accent | #8B5CF6 (hover #7C3AED, glow at 20% opacity) |
| ok / warn / fail | #22C55E / #F59E0B / #EF4444 |
| flow (traffic particles) | #22D3EE |

Light theme: same tokens with inverted surfaces; violet and status colours unchanged.

Rank colours: Intern grey, Junior green, SDE cyan, Senior blue, Staff violet, Principal orange, Distinguished red.

## Type
Geist Sans for interface text; Geist Mono for every number (latency, QPS, rating, timers).

## Components and motion
- Architecture parts: flat icons in rounded tiles with a health ring that fills and changes colour under load.
- Requests: cyan particles along connections; they bunch at bottlenecks and turn red when dropped.
- Panels: 1px borders, soft violet focus glows, no heavy shadows.
- Interface motion 150–250 ms. Drama (slow motion, shake) only for chaos banners, the replay failure moment and the victory card.
- Mobile: haptics on place, chaos hit and victory; bottom sheets. Web: Cmd+K and keyboard shortcuts.

## Accessibility
Colour is never the only signal: pair with an icon and label. Respect reduced-motion.
