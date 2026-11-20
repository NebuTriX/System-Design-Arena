package ai_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/ai"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/engine/sim"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

// scoredRun plays the cheap design on a Quick Build scenario, as the worker would.
func scoredRun(t *testing.T) (*arenav1.Submission, *arenav1.Match) {
	t.Helper()
	sc, info, err := scenarios.Pick(arenav1.Format_FORMAT_QUICK_BUILD, "", 7)
	if err != nil {
		t.Fatal(err)
	}
	match := &arenav1.Match{Id: "mch_1", Format: arenav1.Format_FORMAT_QUICK_BUILD, Seed: 7, Scenario: sc, ScenarioInfo: info, PlayerId: "p1"}
	pd, _, err := ai.ParseDesign(cheap, match.GetFormat(), 0)
	if err != nil {
		t.Fatal(err)
	}
	scen, _ := simconv.ScenarioFromProto(sc)
	d, _ := simconv.DesignFromProto(pd)
	res, err := sim.Run(7, scen, d)
	if err != nil {
		t.Fatal(err)
	}
	sub := &arenav1.Submission{Id: "sub_1", MatchId: "mch_1", PlayerId: "p1", Design: pd,
		Status: arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED, Result: simconv.ResultToProto(res, scen, d)}
	return sub, match
}

func TestCoachKeepsOnlyVerifiedFixes(t *testing.T) {
	sub, match := scoredRun(t)
	scen, _ := simconv.ScenarioFromProto(match.GetScenario())
	d, _ := simconv.DesignFromProto(sub.GetDesign())
	cands := ai.Fixes(7, scen, d, int(sub.GetResult().GetSummary().GetScore()))
	if len(cands) == 0 {
		t.Fatal("a one-app, one-database design should have a fix that helps")
	}
	best := cands[0]
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) {
		if r.Search {
			return ai.Response{Text: "In 2021 a shop's database fell over at a sale.", Sources: []ai.Source{{Title: "Postmortem", URL: "https://example.com/pm"}}}, nil
		}
		if !strings.Contains(r.Prompt, best.Move.ID) {
			t.Errorf("prompt should list the verified fix %s", best.Move.ID)
		}
		return ai.Response{Text: fmt.Sprintf(`{"summary":"It buckled at peak.","why_failed":"The database ran out of room.",
"fixes":[{"move_id":"replica:mainframe","title":"Invented","why":"nope"},{"move_id":%q,"title":"Do this","why":"Because."},{"move_id":%q,"title":"Again","why":"dup"}]}`, best.Move.ID, best.Move.ID)}, nil
	}}
	c, err := ai.NewCoach(fake, ai.NewCap(5), quiet).Coaching(context.Background(), sub, match)
	if err != nil {
		t.Fatal(err)
	}
	if !c.GetByGemini() || len(c.GetFixes()) != 1 {
		t.Fatalf("want one fix from Gemini, got %+v", c)
	}
	if sub.GetResult().GetFailure() != nil && (c.GetRealWorld() == "" || len(c.GetSources()) != 1) {
		t.Fatalf("a grounded outage with its source should be attached: %q %v", c.GetRealWorld(), c.GetSources())
	}
	f := c.GetFixes()[0]
	if f.GetMoveId() != best.Move.ID || int(f.GetScoreAfter()) != best.After || f.GetScoreAfter() <= f.GetScoreBefore() || f.GetDesign() == nil {
		t.Fatalf("fix numbers must be the simulator's: %+v vs %+v", f, best)
	}
}

func TestCoachFallsBackWithoutGemini(t *testing.T) {
	sub, match := scoredRun(t)
	fake := &ai.Fake{Fn: func(ai.Request) (ai.Response, error) { return ai.Response{}, errors.New("down") }}
	coach := ai.NewCoach(fake, ai.NewCap(5), quiet)
	c, err := coach.Coaching(context.Background(), sub, match)
	if err != nil {
		t.Fatal(err)
	}
	if c.GetByGemini() || len(c.GetFixes()) == 0 || c.GetSummary() == "" {
		t.Fatalf("fallback coaching = %+v", c)
	}
	calls := fake.CallCount()
	again, _ := coach.Coaching(context.Background(), sub, match)
	if again != c || fake.CallCount() != calls || c.GetRealWorld() != "" {
		t.Fatal("coaching should be cached per submission")
	}
}

func TestRedTeamKeepsWorstMeasuredAttack(t *testing.T) {
	sub, match := scoredRun(t)
	fake := &ai.Fake{AgentFn: func(ctx context.Context, r ai.AgentRequest) (ai.Response, error) {
		tool := r.Tools[0]
		for _, k := range []string{"db_primary_failure", "traffic_spike", "made_up"} {
			_, _ = tool.Run(ctx, map[string]any{"kind": k})
		}
		return ai.Response{Text: "The database failure hurt most."}, nil
	}}
	out, err := ai.NewRedTeam(fake, ai.NewCap(5), quiet).Attack(context.Background(), sub, match)
	if err != nil {
		t.Fatal(err)
	}
	if !out.GetByGemini() || len(out.GetAttempts()) != 2 || out.GetResult() == nil || out.GetExplanation() != "The database failure hurt most." {
		t.Fatalf("red team = attempts %d, gemini %v, %q", len(out.GetAttempts()), out.GetByGemini(), out.GetExplanation())
	}
	for _, a := range out.GetAttempts() {
		if a.GetScore() < out.GetWinner().GetScore() {
			t.Fatalf("winner %v is not the worst attempt %v", out.GetWinner(), a)
		}
	}
}

func TestRedTeamFallsBackToEveryAttack(t *testing.T) {
	sub, match := scoredRun(t)
	fake := &ai.Fake{AgentFn: func(context.Context, ai.AgentRequest) (ai.Response, error) { return ai.Response{}, errors.New("down") }}
	out, err := ai.NewRedTeam(fake, ai.NewCap(5), quiet).Attack(context.Background(), sub, match)
	if err != nil {
		t.Fatal(err)
	}
	if out.GetByGemini() || len(out.GetAttempts()) != len(ai.AttackKinds) || out.GetExplanation() == "" {
		t.Fatalf("fallback red team = %+v", out)
	}
}
