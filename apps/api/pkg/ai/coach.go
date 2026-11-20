package ai

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"google.golang.org/genai"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/content"
	"arena/engine/sim"
)

//go:embed prompts/coach.md
var coachSystem string

const (
	coachTimeout = 90 * time.Second
	// How many verified fixes Gemini chooses from, and how many it may keep.
	coachCandidates = 8
	coachFixes      = 3
)

// Coach explains a scored run and suggests fixes. The fixes are found and
// measured by the simulator first; Gemini only chooses among them and explains,
// so every number a player sees is real.
type Coach struct {
	model Model
	cap   *Cap
	log   *slog.Logger

	mu    sync.Mutex
	cache map[string]*arenav1.Coaching
}

func NewCoach(m Model, c *Cap, log *slog.Logger) *Coach {
	return &Coach{model: m, cap: c, log: log, cache: map[string]*arenav1.Coaching{}}
}

// Candidate is one single change to a design, run on the match's own seed.
type Candidate struct {
	Move   content.Move
	Title  string
	Before int
	After  int
	Cost   int
	Design sim.Design
}

// Fixes runs every one-step move that fits the budget on the same seed and
// returns those that raised the score, best first.
func Fixes(seed uint64, scenario sim.Scenario, design sim.Design, before int) []Candidate {
	var out []Candidate
	for _, m := range content.Moves(design) {
		d, err := content.Apply(design, m)
		if err != nil {
			continue
		}
		cost := sim.Cost(d)
		if scenario.Budget > 0 && cost > scenario.Budget {
			continue
		}
		res, err := sim.Run(seed, scenario, d)
		if err != nil {
			continue
		}
		after := int(simconv.ResultToProto(res, scenario, d).GetSummary().GetScore())
		if after <= before {
			continue
		}
		out = append(out, Candidate{Move: m, Title: MoveTitle(design, m), Before: before, After: after, Cost: cost, Design: d})
	}
	// Stable order: biggest gain first, then the moves' own order.
	sort.SliceStable(out, func(i, j int) bool { return out[i].After > out[j].After })
	return out
}

// Coaching returns the coaching for a scored submission of match.
func (c *Coach) Coaching(ctx context.Context, sub *arenav1.Submission, match *arenav1.Match) (*arenav1.Coaching, error) {
	c.mu.Lock()
	if hit, ok := c.cache[sub.GetId()]; ok {
		c.mu.Unlock()
		return hit, nil
	}
	c.mu.Unlock()

	scenario, err := simconv.ScenarioFromProto(match.GetScenario())
	if err != nil {
		return nil, err
	}
	design, err := simconv.DesignFromProto(sub.GetDesign())
	if err != nil {
		return nil, err
	}
	before := int(sub.GetResult().GetSummary().GetScore())
	cands := Fixes(match.GetSeed(), scenario, design, before)
	if len(cands) > coachCandidates {
		cands = cands[:coachCandidates]
	}

	out := fallbackCoaching(sub, design, cands)
	if c.cap.Allow(sub.GetPlayerId()) {
		cctx, cancel := context.WithTimeout(ctx, coachTimeout)
		g, err := c.ask(cctx, sub, match, design, cands)
		cancel()
		if err != nil {
			c.log.Warn("gemini coach failed; using the simulator's own words", "submission", sub.GetId(), "err", err)
		} else {
			out = g
		}
		if f := sub.GetResult().GetFailure(); f != nil {
			gctx, cancel := context.WithTimeout(ctx, groundTimeout)
			c.ground(gctx, out, design, f)
			cancel()
		}
	}
	c.mu.Lock()
	c.cache[sub.GetId()] = out
	c.mu.Unlock()
	return out, nil
}

type wireCoaching struct {
	Summary   string `json:"summary"`
	WhyFailed string `json:"why_failed"`
	Fixes     []struct {
		MoveID string `json:"move_id"`
		Title  string `json:"title"`
		Why    string `json:"why"`
	} `json:"fixes"`
}

var coachSchema = &genai.Schema{
	Type:     genai.TypeObject,
	Required: []string{"summary", "why_failed", "fixes"},
	Properties: map[string]*genai.Schema{
		"summary":    {Type: genai.TypeString, Description: "One or two sentences on how the run went."},
		"why_failed": {Type: genai.TypeString, Description: "What failed first and why; empty if nothing failed."},
		"fixes": {
			Type: genai.TypeArray,
			Items: &genai.Schema{
				Type:     genai.TypeObject,
				Required: []string{"move_id", "title", "why"},
				Properties: map[string]*genai.Schema{
					"move_id": {Type: genai.TypeString, Description: "Exactly one of the verified move ids you were given."},
					"title":   {Type: genai.TypeString, Description: "Under 8 words, e.g. Add a database replica."},
					"why":     {Type: genai.TypeString, Description: "One or two sentences tying the fix to what failed."},
				},
			},
		},
	},
}

func (c *Coach) ask(ctx context.Context, sub *arenav1.Submission, match *arenav1.Match, design sim.Design, cands []Candidate) (*arenav1.Coaching, error) {
	resp, err := c.model.Generate(ctx, Request{System: coachSystem, Prompt: coachPrompt(sub, match, design, cands), Schema: coachSchema})
	if err != nil {
		return nil, err
	}
	var w wireCoaching
	if err := json.Unmarshal([]byte(strings.TrimSpace(resp.Text)), &w); err != nil {
		return nil, fmt.Errorf("coach answer is not JSON: %w", err)
	}
	byID := map[string]Candidate{}
	for _, cd := range cands {
		byID[cd.Move.ID] = cd
	}
	out := &arenav1.Coaching{Summary: strings.TrimSpace(w.Summary), WhyFailed: strings.TrimSpace(w.WhyFailed), ByGemini: true}
	seen := map[string]bool{}
	for _, f := range w.Fixes {
		cd, ok := byID[f.MoveID]
		if !ok || seen[f.MoveID] || len(out.Fixes) == coachFixes {
			continue // only fixes the simulator measured, once each
		}
		seen[f.MoveID] = true
		title := strings.TrimSpace(f.Title)
		if title == "" {
			title = cd.Title
		}
		out.Fixes = append(out.Fixes, fixProto(cd, title, strings.TrimSpace(f.Why)))
	}
	if sub.GetResult().GetFailure() == nil {
		out.WhyFailed = ""
	}
	if out.Summary == "" {
		return nil, fmt.Errorf("coach answer has no summary")
	}
	return out, nil
}

const groundTimeout = 30 * time.Second

// ground adds a real public outage like this run's failure, found with Google
// Search. Best effort: on any problem the coaching stays as it is.
func (c *Coach) ground(ctx context.Context, out *arenav1.Coaching, design sim.Design, f *arenav1.FailureMoment) {
	var fixes []string
	for _, fx := range out.GetFixes() {
		fixes = append(fixes, fx.GetTitle())
	}
	prompt := fmt.Sprintf(`In a system design game, a player's %s failed first (reason: %s). Suggested fixes: %s.
Use Google Search to find ONE real, publicly documented production outage or postmortem with the same failure pattern. In at most two plain sentences: name the company and year, say what failed, and how a fix like the ones above helped or would have helped. If you cannot find a real one, answer exactly NONE.`,
		kindOf(design, f.GetNodeId()), enumName(f.GetReason().String(), "FAILURE_REASON_", "failure"), strings.Join(fixes, "; "))
	resp, err := c.model.Generate(ctx, Request{Prompt: prompt, Search: true})
	if err != nil {
		c.log.Warn("search grounding failed", "err", err)
		return
	}
	text := strings.TrimSpace(resp.Text)
	if text == "" || strings.EqualFold(strings.Trim(text, ". "), "NONE") || len(resp.Sources) == 0 {
		return // only a grounded answer, with its sources, is shown
	}
	out.RealWorld = text
	seen := map[string]bool{}
	for _, s := range resp.Sources {
		if seen[s.URL] || len(out.Sources) == 3 {
			continue
		}
		seen[s.URL] = true
		out.Sources = append(out.Sources, &arenav1.WebSource{Title: s.Title, Url: s.URL})
	}
}

func fixProto(cd Candidate, title, why string) *arenav1.CoachFix {
	return &arenav1.CoachFix{
		MoveId: cd.Move.ID, Title: title, Why: why, ScoreBefore: int32(cd.Before), ScoreAfter: int32(cd.After),
		CostAfter: int32(cd.Cost), Design: simconv.DesignToProto(cd.Design),
	}
}

// fallbackCoaching is written from the simulator's results alone, for when
// Gemini is off, capped or fails.
func fallbackCoaching(sub *arenav1.Submission, design sim.Design, cands []Candidate) *arenav1.Coaching {
	res := sub.GetResult()
	out := &arenav1.Coaching{Summary: fmt.Sprintf("You scored %d of 1000.", res.GetSummary().GetScore())}
	if f := res.GetFailure(); f != nil {
		out.WhyFailed = fmt.Sprintf("Your %s failed first at tick %d (%s).", kindOf(design, f.GetNodeId()), f.GetTick(), enumName(f.GetReason().String(), "FAILURE_REASON_", "failure"))
	}
	for i, cd := range cands {
		if i == coachFixes {
			break
		}
		out.Fixes = append(out.Fixes, fixProto(cd, cd.Title, ""))
	}
	return out
}

// MoveTitle names a move in plain words.
func MoveTitle(d sim.Design, m content.Move) string {
	switch m.Kind {
	case content.MoveReplica:
		return "Add a replica to the " + kindOf(d, m.Node)
	case content.MoveCache:
		return "Put a cache in front of the " + kindOf(d, m.Node)
	case content.MoveLoadBalancer:
		return "Put a load balancer in front of the app servers"
	case content.MoveFailover:
		return "Turn on failover"
	case content.MoveRetryBackoff:
		return "Turn on retry with backoff"
	case content.MoveCircuitBreaker:
		return "Turn on the circuit breaker"
	}
	return m.ID
}

var kindWords = map[sim.Kind]string{
	sim.KindClient: "clients", sim.KindCDN: "CDN", sim.KindLoadBalancer: "load balancer", sim.KindAppServer: "app servers",
	sim.KindCache: "cache", sim.KindSQLDB: "SQL database", sim.KindNoSQLDB: "NoSQL database", sim.KindQueue: "queue",
}

func kindOf(d sim.Design, id string) string {
	for _, n := range d.Nodes {
		if n.ID == id {
			if w, ok := kindWords[n.Kind]; ok {
				return w
			}
			return string(n.Kind)
		}
	}
	return id
}

// describeDesign lists a design's parts and wiring for a prompt.
func describeDesign(d sim.Design) string {
	var b strings.Builder
	for _, n := range d.Nodes {
		fmt.Fprintf(&b, "- %s: %s x%d\n", n.ID, n.Kind, n.Replicas)
	}
	var edges []string
	for _, e := range d.Edges {
		edges = append(edges, e.From+"->"+e.To)
	}
	fmt.Fprintf(&b, "Wiring: %s\n", strings.Join(edges, ", "))
	r := d.Resilience
	fmt.Fprintf(&b, "Resilience: failover=%v retry_backoff=%v circuit_breaker=%v\n", r.Failover, r.RetryBackoff, r.CircuitBreaker)
	return b.String()
}

func describeRun(res *arenav1.SimResult, design sim.Design) string {
	var b strings.Builder
	s := res.GetSummary()
	fmt.Fprintf(&b, "Score %d/1000 (reliability %d/700, latency %d/200, efficiency %d/100). Availability %.1f%%, average latency %dms, cost %d of budget %d.\n",
		s.GetScore(), s.GetReliabilityPoints(), s.GetLatencyPoints(), s.GetEfficiencyPoints(), float64(s.GetAvailabilityPermille())/10, s.GetAvgLatencyMs(), s.GetCost(), s.GetBudget())
	b.WriteString("Chaos events:\n")
	for _, e := range res.GetEvents() {
		target := ""
		if e.GetTargetId() != "" {
			target = " on " + e.GetTargetId() + " (" + kindOf(design, e.GetTargetId()) + ")"
		}
		fmt.Fprintf(&b, "- %s at tick %d for %d ticks%s\n", enumName(e.GetKind().String(), "CHAOS_KIND_", "chaos"), e.GetStartTick(), e.GetDuration(), target)
	}
	if f := res.GetFailure(); f != nil {
		fmt.Fprintf(&b, "First failure: %s (%s) at tick %d, reason %s.\n", f.GetNodeId(), kindOf(design, f.GetNodeId()), f.GetTick(), enumName(f.GetReason().String(), "FAILURE_REASON_", "unknown"))
	} else {
		b.WriteString("Nothing failed.\n")
	}
	return b.String()
}

func coachPrompt(sub *arenav1.Submission, match *arenav1.Match, design sim.Design, cands []Candidate) string {
	var b strings.Builder
	info, sc := match.GetScenarioInfo(), match.GetScenario()
	fmt.Fprintf(&b, "Scenario: %s. %s\n", info.GetTitle(), info.GetBrief())
	fmt.Fprintf(&b, "Traffic: %d to %d requests per tick, %d%% writes, budget %d.\n\n", sc.GetBaseRps(), sc.GetPeakRps(), sc.GetWritePct(), sc.GetBudget())
	b.WriteString("The player's design:\n" + describeDesign(design) + "\nHow it ran:\n" + describeRun(sub.GetResult(), design))
	if rv := sub.GetResult().GetReview(); rv != nil {
		var codes []string
		for _, it := range append([]*arenav1.ReviewItem{rv.GetHeadline()}, rv.GetDecisions()...) {
			if it != nil {
				codes = append(codes, enumName(it.GetCode().String(), "REVIEW_CODE_", "")+" "+it.GetNodeId())
			}
		}
		fmt.Fprintf(&b, "Simulator review codes: %s\n", strings.Join(codes, "; "))
	}
	if sd := sub.GetShowdown(); sd.GetOpponent() != nil {
		if od, err := simconv.DesignFromProto(sd.GetOpponentDesign()); err == nil {
			fmt.Fprintf(&b, "\nOpponent %s scored %d with:\n%s", sd.GetOpponent().GetName(), sd.GetOpponentResult().GetSummary().GetScore(), describeDesign(od))
		}
	}
	b.WriteString("\nVerified fixes (each was re-run on the same seed by the simulator; choose only from these ids):\n")
	if len(cands) == 0 {
		b.WriteString("(none: no single change within the budget raises the score; return an empty fixes list)\n")
	}
	for _, cd := range cands {
		fmt.Fprintf(&b, "- %s: %s, score %d -> %d, cost %d\n", cd.Move.ID, cd.Title, cd.Before, cd.After, cd.Cost)
	}
	return b.String()
}
