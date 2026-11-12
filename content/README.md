# content

Game content, and the Go module (`arena/content`) that loads it. Files are embedded, so every API build carries the content it was tested with. Authoring rules and the file format are in the `scenario-authoring` skill.

| Folder | Launch target | Now |
|---|---|---|
| `blitz/` | 20 scenarios | 4 |
| `quick-build/` | 20 scenarios | 4 |
| `daily-outage/` | 30 puzzles | – |
| `showdown/` | 4 weekly contests | – |
| `ghosts/` | ~50 seed designs per format | – |
| `learn/` | concept pages for the public site | – |

```bash
go test arena/content/...
```

That loads and validates every scenario and runs the balance gate (about 25 seconds; `-short` skips the gate). Add `-run BalanceGate -v` to see the numbers behind each scenario.
