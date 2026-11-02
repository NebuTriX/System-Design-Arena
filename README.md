# System Design Arena

"Codeforces for system design": rated, short, competitive matches where your architecture is tested against a fair, seeded simulator. Web, iOS and Android.

The plan lives in the Claude Docs doc "System Design Arena — MVP Plan" (see `CLAUDE.md` for the link and a summary).

## Layout
| Path | What |
|---|---|
| `apps/mobile` | Expo app (iOS, Android) |
| `apps/site` | Astro public site (SEO) |
| `apps/play` | React + Vite game web app, served under `/play` |
| `apps/api` | Go API + WebSocket gateway |
| `engine/sim` | Go simulator core (deterministic) |
| `engine/worker` | Go worker consuming SQS jobs |
| `engine/wasm` | TinyGo WASM build for web previews |
| `proto` | Protobuf schemas, single source of truth for API contracts |
| `packages/core` | Generated TS client, shared types, rating maths |
| `packages/replay` | Replay data model shared by web and mobile |
| `packages/config` | Shared TypeScript, lint and Tailwind config |
| `content` | Scenarios, Daily Outages, ghost designs, learn pages |
| `infra` | Terraform (ap-south-1) |

## Tooling
Node + pnpm workspaces, Go workspace (`go.work`), moon task graph, buf for codegen.

```bash
pnpm install
pnpm gen          # buf generate
pnpm test:go      # Go tests, including determinism tests
moon run :test    # everything, via moon
```

## Rules that matter
Server results are authoritative. The simulator must be deterministic: same seed and design give the same result. See `CLAUDE.md`.
