package ai

import (
	"context"
	_ "embed"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"google.golang.org/genai"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/engine/sim"
)

//go:embed prompts/redteam.md
var redTeamSystem string

const (
	redTeamTimeout = 150 * time.Second
	// MaxAttacks is how many attacks the Chaos Master may try.
	MaxAttacks = 5
)

// AttackKinds are the chaos events an attack may add, in a fixed order.
var AttackKinds = []arenav1.ChaosKind{
	arenav1.ChaosKind_CHAOS_KIND_TRAFFIC_SPIKE,
	arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH,
	arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE,
	arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH,
	arenav1.ChaosKind_CHAOS_KIND_HOT_KEY,
	arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY,
}

// RedTeam is the Chaos Master: Gemini tries extra chaos events against a
// scored design through the simulator and keeps the one that hurts most. Like
// a Weekly Showdown hack, an attack appends one event to the match's own
// scenario, so its timing and target come from the seed, not from Gemini.
type RedTeam struct {
	model Agent
	cap   *Cap
	log   *slog.Logger

	mu    sync.Mutex
	cache map[string]*arenav1.RedTeamResponse
}

func NewRedTeam(m Agent, c *Cap, log *slog.Logger) *RedTeam {
	return &RedTeam{model: m, cap: c, log: log, cache: map[string]*arenav1.RedTeamResponse{}}
}

// attacker runs attacks and remembers each, so the winner is chosen from what
// the simulator measured, whatever Gemini says.
type attacker struct {
	seed     uint64
	scenario *arenav1.Scenario
	design   sim.Design
	mu       sync.Mutex
	tried    []*arenav1.Attack
	results  map[arenav1.ChaosKind]*arenav1.SimResult
}

func (a *attacker) attack(kind arenav1.ChaosKind) (*arenav1.Attack, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, done := a.results[kind]; done {
		for _, t := range a.tried {
			if t.GetKind() == kind {
				return t, nil
			}
		}
	}
	sc, err := simconv.ScenarioFromProto(scenarios.Hacked(a.scenario, kind))
	if err != nil {
		return nil, err
	}
	res, err := sim.Run(a.seed, sc, a.design)
	if err != nil {
		return nil, err
	}
	pr := simconv.ResultToProto(res, sc, a.design)
	at := &arenav1.Attack{
		Kind: kind, Score: pr.GetSummary().GetScore(), AvailabilityPermille: pr.GetSummary().GetAvailabilityPermille(),
		Broke: pr.GetFailure() != nil, FailedNodeId: pr.GetFailure().GetNodeId(),
	}
	a.tried = append(a.tried, at)
	a.results[kind] = pr
	return at, nil
}

// worst is the attack that left the lowest score; ties go to the earlier try.
func (a *attacker) worst() *arenav1.Attack {
	var w *arenav1.Attack
	for _, t := range a.tried {
		if w == nil || t.GetScore() < w.GetScore() {
			w = t
		}
	}
	return w
}

func chaosFromName(s string) (arenav1.ChaosKind, bool) {
	v, ok := arenav1.ChaosKind_value["CHAOS_KIND_"+strings.ToUpper(strings.TrimSpace(s))]
	return arenav1.ChaosKind(v), ok && v != 0
}

// Attack red-teams a scored submission of match.
func (r *RedTeam) Attack(ctx context.Context, sub *arenav1.Submission, match *arenav1.Match) (*arenav1.RedTeamResponse, error) {
	r.mu.Lock()
	if hit, ok := r.cache[sub.GetId()]; ok {
		r.mu.Unlock()
		return hit, nil
	}
	r.mu.Unlock()
	design, err := simconv.DesignFromProto(sub.GetDesign())
	if err != nil {
		return nil, err
	}
	a := &attacker{seed: match.GetSeed(), scenario: match.GetScenario(), design: design, results: map[arenav1.ChaosKind]*arenav1.SimResult{}}
	baseline := sub.GetResult().GetSummary().GetScore()

	explanation, byGemini := "", false
	if r.cap.Allow(sub.GetPlayerId()) {
		actx, cancel := context.WithTimeout(ctx, redTeamTimeout)
		resp, err := r.model.Run(actx, AgentRequest{
			System: redTeamSystem, Prompt: redTeamPrompt(sub, match, design), MaxCalls: MaxAttacks,
			Tools: []Tool{{
				Name:        "simulate_attack",
				Description: "Run the player's design again on the same seed with one extra chaos event of this kind. Returns the score and whether and where it broke.",
				Params: &genai.Schema{
					Type: genai.TypeObject, Required: []string{"kind"},
					Properties: map[string]*genai.Schema{"kind": {Type: genai.TypeString, Enum: attackNames()}},
				},
				Run: func(_ context.Context, args map[string]any) (map[string]any, error) {
					name, _ := args["kind"].(string)
					kind, ok := chaosFromName(name)
					if !ok {
						return nil, fmt.Errorf("unknown attack %q; use one of %s", name, strings.Join(attackNames(), ", "))
					}
					at, err := a.attack(kind)
					if err != nil {
						return nil, err
					}
					out := map[string]any{"score": at.GetScore(), "baseline_score": baseline, "availability_percent": float64(at.GetAvailabilityPermille()) / 10, "broke": at.GetBroke()}
					if at.GetBroke() {
						out["first_failure"] = at.GetFailedNodeId() + " (" + kindOf(design, at.GetFailedNodeId()) + ")"
					}
					return out, nil
				},
			}},
		})
		cancel()
		if err != nil {
			r.log.Warn("chaos master agent failed; trying every attack instead", "submission", sub.GetId(), "err", err)
		} else {
			explanation, byGemini = strings.TrimSpace(resp.Text), true
		}
	}
	// Without Gemini, or if it tried nothing, try every attack: six cheap runs.
	if len(a.tried) == 0 {
		byGemini, explanation = false, ""
		for _, k := range AttackKinds {
			if _, err := a.attack(k); err != nil {
				return nil, err
			}
		}
	}
	w := a.worst()
	if explanation == "" {
		explanation = fallbackExplanation(w, baseline, design)
	}
	out := &arenav1.RedTeamResponse{
		BaselineScore: baseline, Attempts: a.tried, Winner: w, Explanation: explanation, Result: a.results[w.GetKind()], ByGemini: byGemini,
	}
	r.mu.Lock()
	r.cache[sub.GetId()] = out
	r.mu.Unlock()
	return out, nil
}

func attackNames() []string {
	var out []string
	for _, k := range AttackKinds {
		out = append(out, enumName(k.String(), "CHAOS_KIND_", ""))
	}
	return out
}

func fallbackExplanation(w *arenav1.Attack, baseline int32, design sim.Design) string {
	name := strings.ReplaceAll(enumName(w.GetKind().String(), "CHAOS_KIND_", "chaos"), "_", " ")
	if w.GetBroke() {
		return fmt.Sprintf("One more %s took your score from %d to %d; your %s failed first.", name, baseline, w.GetScore(), kindOf(design, w.GetFailedNodeId()))
	}
	return fmt.Sprintf("Your design held against every extra attack; the worst, one more %s, took your score from %d to %d.", name, baseline, w.GetScore())
}

func redTeamPrompt(sub *arenav1.Submission, match *arenav1.Match, design sim.Design) string {
	var b strings.Builder
	info, sc := match.GetScenarioInfo(), match.GetScenario()
	fmt.Fprintf(&b, "Scenario: %s. Traffic %d to %d requests per tick, %d%% writes.\n\n", info.GetTitle(), sc.GetBaseRps(), sc.GetPeakRps(), sc.GetWritePct())
	b.WriteString("The player's design:\n" + describeDesign(design) + "\nHow it ran without your attack:\n" + describeRun(sub.GetResult(), design))
	fmt.Fprintf(&b, "\nYou have %d attacks. Find the single extra chaos event that hurts this design most.", MaxAttacks)
	return b.String()
}
