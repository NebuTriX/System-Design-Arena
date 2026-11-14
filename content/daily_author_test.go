package content

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestDailyAuthor helps write Daily Outages. Point ARENA_DAILY_DRAFTS at a
// folder of puzzle drafts (the file format without seed and answer is enough)
// and it tries each draft on seeds 1..40 and a few peak loads, printing the
// combinations that pass Validate with the answer and the moves that fix it:
//
//	ARENA_DAILY_DRAFTS=path/to/drafts go test arena/content -run DailyAuthor -v
func TestDailyAuthor(t *testing.T) {
	dir := os.Getenv("ARENA_DAILY_DRAFTS")
	if dir == "" {
		t.Skip("set ARENA_DAILY_DRAFTS to a folder of puzzle drafts")
	}
	paths, err := filepath.Glob(filepath.Join(dir, "*.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var draft Puzzle
		if err := decodeStrict(raw, &draft); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		found := 0
		for _, peakPct := range []int{80, 90, 100, 110, 125, 140} {
			for seed := uint64(1); seed <= 40 && found < 6; seed++ {
				p := draft
				p.Seed = seed
				p.Traffic.PeakRPS = draft.Traffic.PeakRPS * peakPct / 100
				out, err := p.Outage()
				if err != nil {
					t.Fatalf("%s: %v", path, err)
				}
				p.Answer = AnswerOf(out)
				if err := p.Validate(); err != nil {
					continue
				}
				var fixes []string
				for _, m := range p.FixingMoves() {
					fixes = append(fixes, m.ID)
				}
				fit := 0
				for _, m := range Moves(p.Design.Sim()) {
					if _, _, err := p.Try(m); err == nil {
						fit++
					}
				}
				t.Logf("%s peak=%d seed=%d answer=%s/%s fails@%d score=%d fixes(%d of %d)=%s",
					filepath.Base(path), p.Traffic.PeakRPS, seed, p.Answer.Part, p.Answer.Cause,
					out.Failure.Tick, out.Summary.Score, len(fixes), fit, strings.Join(fixes, ","))
				found++
			}
		}
		if found == 0 {
			t.Logf("%s: no seed or peak passes; last error on seed 1: %v", filepath.Base(path), firstError(draft))
		}
	}
}

func firstError(p Puzzle) error {
	p.Seed = 1
	if out, err := p.Outage(); err == nil {
		p.Answer = AnswerOf(out)
	}
	return p.Validate()
}
