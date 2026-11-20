package ai_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/ai"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/store"
)

const cheap = `{"nodes":[{"id":"client","kind":"client","replicas":1},{"id":"app","kind":"app_server","replicas":1},{"id":"db","kind":"sql_db","replicas":1}],
"edges":[{"from":"client","to":"app"},{"from":"app","to":"db"}],
"resilience":{"failover":false,"retry_backoff":false,"circuit_breaker":false},"rationale":"Small and cheap."}`

const fork = `{"nodes":[{"id":"client","kind":"client","replicas":1},{"id":"app","kind":"app_server","replicas":1},{"id":"db","kind":"sql_db","replicas":1},{"id":"q","kind":"queue","replicas":1}],
"edges":[{"from":"client","to":"app"},{"from":"app","to":"db"},{"from":"app","to":"q"}],
"resilience":{"failover":false,"retry_backoff":false,"circuit_breaker":false},"rationale":"Writes go to a queue."}`

func TestParseDesign(t *testing.T) {
	d, why, err := ai.ParseDesign(cheap, arenav1.Format_FORMAT_QUICK_BUILD, 0)
	if err != nil || len(d.GetNodes()) != 3 || why != "Small and cheap." {
		t.Fatalf("cheap design: %v %v %q", err, d, why)
	}
	if _, _, err := ai.ParseDesign(fork, arenav1.Format_FORMAT_BLITZ, 0); err != nil {
		t.Fatalf("a fork is fine in Blitz: %v", err)
	}
	// Two app replicas (cost 4) and failover (2) on a budget of 7: trimmed, not rejected.
	big := strings.Replace(strings.Replace(cheap, `"app_server","replicas":1`, `"app_server","replicas":2`, 1), `"failover":false`, `"failover":true`, 1)
	td, why, err := ai.ParseDesign(big, arenav1.Format_FORMAT_BLITZ, 7)
	if err != nil || !strings.Contains(why, "trimmed") {
		t.Fatalf("a slightly over-budget design should be trimmed: %v %q", err, why)
	}
	if td.GetNodes()[1].GetReplicas() != 1 || !td.GetResilience().GetFailover() {
		t.Fatalf("trim should drop a replica before resilience: %v", td)
	}
	for name, c := range map[string]struct {
		text   string
		format arenav1.Format
		budget int
		want   string
	}{
		"not json":     {"nope", arenav1.Format_FORMAT_BLITZ, 0, "not valid JSON"},
		"over budget":  {cheap, arenav1.Format_FORMAT_BLITZ, 4, "over the budget"},
		"no client":    {strings.ReplaceAll(cheap, `"kind":"client"`, `"kind":"cdn"`), arenav1.Format_FORMAT_BLITZ, 0, "client"},
		"quick forks":  {fork, arenav1.Format_FORMAT_QUICK_BUILD, 0, "Quick Build"},
		"unknown kind": {strings.ReplaceAll(cheap, `"sql_db"`, `"mainframe"`), arenav1.Format_FORMAT_BLITZ, 0, "unknown kind"},
	} {
		if _, _, err := ai.ParseDesign(c.text, c.format, c.budget); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: got %v, want an error mentioning %q", name, err, c.want)
		}
	}
}

func newBots(t *testing.T, m ai.Model, capN int) (*ai.Bots, *arenav1.Match) {
	t.Helper()
	st := store.NewMemory()
	seeds, err := scenarios.SeedGhosts()
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SeedGhosts(context.Background(), seeds); err != nil {
		t.Fatal(err)
	}
	sc, info, err := scenarios.Pick(arenav1.Format_FORMAT_QUICK_BUILD, "", 7)
	if err != nil {
		t.Fatal(err)
	}
	m0 := &arenav1.Match{Id: "mch_1", Format: arenav1.Format_FORMAT_QUICK_BUILD, Seed: 7, Scenario: sc, ScenarioInfo: info, PlayerId: "p1"}
	return ai.NewBots(st, m, ai.NewCap(capN), slog.New(slog.NewTextHandler(io.Discard, nil))), m0
}

func TestBotPlaysGeminiDesign(t *testing.T) {
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) { return ai.Response{Text: cheap}, nil }}
	bots, match := newBots(t, fake, 5)
	opp, err := bots.Start(context.Background(), match, arenav1.AiTier_AI_TIER_STAFF)
	if err != nil {
		t.Fatal(err)
	}
	if opp.GetName() != "Gemini Staff" || opp.GetRating() != ai.StaffRating || opp.GetAiStatus() != arenav1.AiStatus_AI_STATUS_DESIGNING {
		t.Fatalf("opponent = %v", opp)
	}
	g, err := bots.GetGhost(context.Background(), opp.GetGhostId())
	if err != nil || len(g.Design.GetNodes()) != 3 {
		t.Fatalf("ghost = %v, %v", g, err)
	}
	status, notes, _ := bots.Status(opp.GetGhostId())
	if status != arenav1.AiStatus_AI_STATUS_READY || notes != "Small and cheap." {
		t.Fatalf("status %v notes %q", status, notes)
	}
	if !fake.Calls[0].Pro || !strings.Contains(fake.Calls[0].Prompt, match.GetScenarioInfo().GetTitle()) {
		t.Fatalf("staff should use the pro model and see the scenario: %+v", fake.Calls[0])
	}
}

func TestBotRetriesThenFallsBack(t *testing.T) {
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) { return ai.Response{Text: "{}"}, nil }}
	bots, match := newBots(t, fake, 5)
	opp, err := bots.Start(context.Background(), match, arenav1.AiTier_AI_TIER_JUNIOR)
	if err != nil {
		t.Fatal(err)
	}
	g, err := bots.GetGhost(context.Background(), opp.GetGhostId())
	if err != nil || g.Design == nil {
		t.Fatalf("fallback ghost = %v, %v", g, err)
	}
	if fake.CallCount() != 2 || !strings.Contains(fake.Calls[1].Prompt, "previous answer was rejected") {
		t.Fatalf("want one retry quoting the error, got %d calls", fake.CallCount())
	}
	if status, _, _ := bots.Status(opp.GetGhostId()); status != arenav1.AiStatus_AI_STATUS_FALLBACK {
		t.Fatalf("status = %v", status)
	}
}

func TestBotRecoversOnRetry(t *testing.T) {
	n := 0
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) {
		n++
		if n == 1 {
			return ai.Response{}, errors.New("model overloaded")
		}
		return ai.Response{Text: cheap}, nil
	}}
	bots, match := newBots(t, fake, 5)
	opp, _ := bots.Start(context.Background(), match, arenav1.AiTier_AI_TIER_JUNIOR)
	if _, err := bots.GetGhost(context.Background(), opp.GetGhostId()); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := bots.Status(opp.GetGhostId()); status != arenav1.AiStatus_AI_STATUS_READY {
		t.Fatalf("status = %v", status)
	}
}

func TestBotDailyCap(t *testing.T) {
	block := make(chan struct{})
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) { <-block; return ai.Response{Text: cheap}, nil }}
	defer close(block)
	bots, match := newBots(t, fake, 1)
	if _, err := bots.Start(context.Background(), match, arenav1.AiTier_AI_TIER_JUNIOR); err != nil {
		t.Fatal(err)
	}
	if _, err := bots.Start(context.Background(), match, arenav1.AiTier_AI_TIER_JUNIOR); !errors.Is(err, ai.ErrCapped) {
		t.Fatalf("second start: %v, want ErrCapped", err)
	}
}

func TestGetGhostPassesThrough(t *testing.T) {
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) { return ai.Response{Text: cheap}, nil }}
	bots, _ := newBots(t, fake, 1)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if _, err := bots.GetGhost(ctx, "nope"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("unknown ghost: %v", err)
	}
}
