# content

Game content, and the Go module (`arena/content`) that loads it. Files are embedded, so every API build carries the content it was tested with. Authoring rules and the file format are in the `scenario-authoring` skill.

| Folder | Launch target | Now |
|---|---|---|
| `blitz/` | 20 scenarios | 4 |
| `quick-build/` | 20 scenarios | 4 |
| `daily-outage/` | 30 puzzles | 7 |
| `showdown/` | 4 weekly contests | – |
| `ghosts/` | ~50 seed designs per format | 48 (generated) |
| `learn/` | concept pages for the public site | – |

```bash
go test arena/content/...
```

That loads and validates every scenario, seed ghost and Daily Outage (each puzzle is played to check the simulator agrees with its answer and that only some fixes work), runs the balance gate and checks the ghosts are up to date (about 100 seconds on this machine; `-short` skips both heavy checks). Add `-run BalanceGate -v` to see the numbers behind each scenario. After changing a scenario or the engine, regenerate the ghosts with `go test arena/content -run TestSeedGhosts -update`.
