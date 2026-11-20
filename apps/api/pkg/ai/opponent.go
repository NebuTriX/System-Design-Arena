package ai

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"google.golang.org/genai"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/engine/sim"
)

// Fixed ratings the bots play at, so a game against one moves Elo like a game
// against a ghost of that rating.
const (
	JuniorRating = 1200
	StaffRating  = 1700

	// How long Gemini gets to design, retry included. A submission that
	// arrives first waits for it.
	designTimeout = 110 * time.Second
	// One model call; the retry gets what is left of designTimeout.
	attemptTimeout = 50 * time.Second
	// The prefix of a bot's ghost ID; the rest is the match ID.
	botPrefix = "ai_"
)

//go:embed prompts/opponent.md
var opponentSystem string

// TierInfo is what players see for a bot tier.
func TierInfo(t arenav1.AiTier) (name string, rating int) {
	if t == arenav1.AiTier_AI_TIER_STAFF {
		return "Gemini Staff", StaffRating
	}
	return "Gemini Junior", JuniorRating
}

// Bots lets Gemini play matches as a ghost. It wraps the store: a bot's ghost
// lives here, in memory, and GetGhost waits for Gemini's design (or the seed
// ghost that replaces it) so the runner plays it like any other ghost.
type Bots struct {
	store.Store
	model Model
	cap   *Cap
	log   *slog.Logger

	mu   sync.Mutex
	bots map[string]*bot
}

type bot struct {
	done   chan struct{}
	ghost  store.Ghost
	status arenav1.AiStatus
	notes  string
}

func NewBots(st store.Store, m Model, c *Cap, log *slog.Logger) *Bots {
	return &Bots{Store: st, model: m, cap: c, log: log, bots: map[string]*bot{}}
}

// Start registers a bot for the match (which must have its ID, format, seed,
// scenario and info set) and starts Gemini designing in the background. The
// returned opponent goes on the match.
func (b *Bots) Start(ctx context.Context, match *arenav1.Match, tier arenav1.AiTier) (*arenav1.Opponent, error) {
	if !b.cap.Allow(match.GetPlayerId()) {
		return nil, ErrCapped
	}
	name, rating := TierInfo(tier)
	scenarioID := match.GetScenarioInfo().GetId()
	// The seed ghost nearest the tier's rating stands in if Gemini fails.
	var fallback *arenav1.Design
	seeds, err := b.Store.NearestGhosts(ctx, match.GetFormat(), scenarioID, rating, match.GetPlayerId(), 1)
	if err != nil {
		return nil, err
	}
	if len(seeds) > 0 {
		fallback = seeds[0].Design
	}
	id := botPrefix + match.GetId()
	bt := &bot{
		done:   make(chan struct{}),
		status: arenav1.AiStatus_AI_STATUS_DESIGNING,
		ghost:  store.Ghost{ID: id, Format: match.GetFormat(), ScenarioID: scenarioID, Name: name, Rating: rating},
	}
	b.mu.Lock()
	b.bots[id] = bt
	b.mu.Unlock()
	go b.design(bt, match, tier, fallback)
	return &arenav1.Opponent{
		GhostId: id, Name: name, Rating: int32(rating), AiTier: tier, AiStatus: arenav1.AiStatus_AI_STATUS_DESIGNING,
	}, nil
}

func (b *Bots) design(bt *bot, match *arenav1.Match, tier arenav1.AiTier, fallback *arenav1.Design) {
	ctx, cancel := context.WithTimeout(context.Background(), designTimeout)
	defer cancel()
	start := time.Now()
	d, notes, err := b.ask(ctx, match, tier)
	b.mu.Lock()
	if err == nil {
		bt.ghost.Design, bt.status, bt.notes = d, arenav1.AiStatus_AI_STATUS_READY, notes
	} else {
		bt.ghost.Design, bt.status = fallback, arenav1.AiStatus_AI_STATUS_FALLBACK
		bt.notes = "Gemini could not finish a valid design in time, so a practice design played in its place."
	}
	b.mu.Unlock()
	close(bt.done)
	b.log.Info("gemini opponent designed", "match", match.GetId(), "tier", tier.String(), "ok", err == nil, "err", err, "took", time.Since(start).Round(time.Millisecond))
}

// ask has Gemini design for the match, with one retry that quotes what was
// wrong with the first answer.
func (b *Bots) ask(ctx context.Context, match *arenav1.Match, tier arenav1.AiTier) (*arenav1.Design, string, error) {
	scenario, err := simconv.ScenarioFromProto(match.GetScenario())
	if err != nil {
		return nil, "", err
	}
	prompt := OpponentPrompt(match, tier)
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		p := prompt
		var bad *invalidDesign
		if errors.As(lastErr, &bad) {
			p += "\n\nYour previous answer was rejected: " + bad.Error() + "\nReturn a corrected design."
		}
		// Staff starts on the stronger model; the retry uses the fast one, so a
		// slow or busy model still yields a Gemini design in time.
		actx, cancel := context.WithTimeout(ctx, attemptTimeout)
		resp, err := b.model.Generate(actx, Request{
			Pro: tier == arenav1.AiTier_AI_TIER_STAFF && attempt == 0, System: opponentSystem, Prompt: p, Schema: designSchema, Think: true,
		})
		cancel()
		if err != nil {
			if ctx.Err() != nil {
				return nil, "", ctx.Err()
			}
			lastErr = err
			continue
		}
		d, rationale, err := ParseDesign(resp.Text, match.GetFormat(), scenario.Budget)
		if err != nil {
			lastErr = &invalidDesign{err}
			continue
		}
		return d, rationale, nil
	}
	return nil, "", lastErr
}

// GetGhost returns a bot's ghost once its design is settled, and any other
// ghost from the store.
func (b *Bots) GetGhost(ctx context.Context, id string) (store.Ghost, error) {
	b.mu.Lock()
	bt, ok := b.bots[id]
	b.mu.Unlock()
	if !ok {
		return b.Store.GetGhost(ctx, id)
	}
	select {
	case <-bt.done:
	case <-ctx.Done():
		return store.Ghost{}, ctx.Err()
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if bt.ghost.Design == nil {
		return store.Ghost{}, fmt.Errorf("%w: gemini failed and no seed ghost fits", store.ErrNotFound)
	}
	return bt.ghost, nil
}

// Status says where a bot's design stands and, once settled, its notes. ok is
// false for an ID that is not a bot.
func (b *Bots) Status(id string) (status arenav1.AiStatus, notes string, ok bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	bt, ok := b.bots[id]
	if !ok {
		return 0, "", false
	}
	return bt.status, bt.notes, true
}

// invalidDesign is an answer that came back but failed the checks; the retry
// quotes it so Gemini can correct itself.
type invalidDesign struct{ err error }

func (e *invalidDesign) Error() string { return e.err.Error() }
func (e *invalidDesign) Unwrap() error { return e.err }

// IsBot reports whether a ghost ID names a Gemini bot.
func IsBot(id string) bool { return strings.HasPrefix(id, botPrefix) }

// wireDesign is the JSON shape Gemini answers with.
type wireDesign struct {
	Nodes []struct {
		ID       string `json:"id"`
		Kind     string `json:"kind"`
		Replicas int    `json:"replicas"`
	} `json:"nodes"`
	Edges []struct {
		From string `json:"from"`
		To   string `json:"to"`
	} `json:"edges"`
	Resilience struct {
		Failover       bool `json:"failover"`
		RetryBackoff   bool `json:"retry_backoff"`
		CircuitBreaker bool `json:"circuit_breaker"`
	} `json:"resilience"`
	Rationale string `json:"rationale"`
}

var kindNames = func() []string {
	var out []string
	for _, k := range sim.Kinds() {
		out = append(out, string(k))
	}
	return out
}()

var designSchema = &genai.Schema{
	Type:     genai.TypeObject,
	Required: []string{"nodes", "edges", "resilience", "rationale"},
	Properties: map[string]*genai.Schema{
		"nodes": {
			Type: genai.TypeArray,
			Items: &genai.Schema{
				Type:     genai.TypeObject,
				Required: []string{"id", "kind", "replicas"},
				Properties: map[string]*genai.Schema{
					"id":       {Type: genai.TypeString, Description: "Short unique id, e.g. app1"},
					"kind":     {Type: genai.TypeString, Enum: kindNames},
					"replicas": {Type: genai.TypeInteger, Description: "1 to 10"},
				},
			},
		},
		"edges": {
			Type: genai.TypeArray,
			Items: &genai.Schema{
				Type:       genai.TypeObject,
				Required:   []string{"from", "to"},
				Properties: map[string]*genai.Schema{"from": {Type: genai.TypeString}, "to": {Type: genai.TypeString}},
			},
		},
		"resilience": {
			Type:     genai.TypeObject,
			Required: []string{"failover", "retry_backoff", "circuit_breaker"},
			Properties: map[string]*genai.Schema{
				"failover": {Type: genai.TypeBoolean}, "retry_backoff": {Type: genai.TypeBoolean}, "circuit_breaker": {Type: genai.TypeBoolean},
			},
		},
		"rationale": {Type: genai.TypeString, Description: "Two or three plain sentences on why this design, for the player to read after the match."},
	},
}

// ParseDesign turns Gemini's JSON into a design and checks it the way a
// player's submission is checked: well formed, within the budget, and for
// Quick Build a single chain.
func ParseDesign(text string, format arenav1.Format, budget int) (*arenav1.Design, string, error) {
	var w wireDesign
	if err := json.Unmarshal([]byte(strings.TrimSpace(text)), &w); err != nil {
		return nil, "", fmt.Errorf("the answer is not valid JSON: %v", err)
	}
	var d sim.Design
	for _, n := range w.Nodes {
		d.Nodes = append(d.Nodes, sim.Node{ID: n.ID, Kind: sim.Kind(n.Kind), Replicas: n.Replicas})
	}
	for _, e := range w.Edges {
		d.Edges = append(d.Edges, sim.Edge{From: e.From, To: e.To})
	}
	d.Resilience = sim.Resilience{Failover: w.Resilience.Failover, RetryBackoff: w.Resilience.RetryBackoff, CircuitBreaker: w.Resilience.CircuitBreaker}
	if err := d.Validate(); err != nil {
		return nil, "", err
	}
	rationale := strings.TrimSpace(w.Rationale)
	if cost := sim.Cost(d); budget > 0 && cost > budget {
		trimmed, ok := fitBudget(d, budget)
		if !ok {
			return nil, "", fmt.Errorf("the design costs %d, over the budget of %d", cost, budget)
		}
		d = trimmed
		rationale += fmt.Sprintf(" (It came in %d over budget, so the arena trimmed replicas to fit.)", cost-budget)
	}
	if format == arenav1.Format_FORMAT_QUICK_BUILD {
		if err := chain(d); err != nil {
			return nil, "", err
		}
	}
	return simconv.DesignToProto(d), strings.TrimSpace(rationale), nil
}

// fitBudget trims a design that is a little over budget: one replica at a time
// from the part with the most (earliest in node order on a tie), then
// resilience settings. It never removes a part, so the shape stays Gemini's.
func fitBudget(d sim.Design, budget int) (sim.Design, bool) {
	out := sim.Design{Nodes: append([]sim.Node(nil), d.Nodes...), Edges: d.Edges, Resilience: d.Resilience}
	for sim.Cost(out) > budget {
		best := -1
		for i, n := range out.Nodes {
			if n.Kind != sim.KindClient && n.Replicas > 1 && (best < 0 || n.Replicas > out.Nodes[best].Replicas) {
				best = i
			}
		}
		switch {
		case best >= 0:
			out.Nodes[best].Replicas--
		case out.Resilience.CircuitBreaker:
			out.Resilience.CircuitBreaker = false
		case out.Resilience.RetryBackoff:
			out.Resilience.RetryBackoff = false
		case out.Resilience.Failover:
			out.Resilience.Failover = false
		default:
			return sim.Design{}, false
		}
	}
	return out, true
}

// chain checks a Quick Build design: one path, no forks, no queue.
func chain(d sim.Design) error {
	in, out := map[string]int{}, map[string]int{}
	for _, e := range d.Edges {
		out[e.From]++
		in[e.To]++
	}
	for _, n := range d.Nodes {
		if n.Kind == sim.KindQueue {
			return errors.New("Quick Build has no queue")
		}
		if out[n.ID] > 1 || in[n.ID] > 1 {
			return fmt.Errorf("Quick Build is a single chain, but %q forks or joins", n.ID)
		}
	}
	return nil
}

// OpponentPrompt describes the match to Gemini: the brief, the traffic, the
// chaos it will face, the budget and the price list.
func OpponentPrompt(match *arenav1.Match, tier arenav1.AiTier) string {
	var b strings.Builder
	sc, info := match.GetScenario(), match.GetScenarioInfo()
	if tier == arenav1.AiTier_AI_TIER_STAFF {
		b.WriteString("You play as a STAFF engineer. Size every part for the peak with headroom, plan for each chaos event, and spend the budget where it buys reliability.\n\n")
	} else {
		b.WriteString("You play as a JUNIOR engineer. Make a sensible, simple design quickly; do not agonise over every chaos event.\n\n")
	}
	fmt.Fprintf(&b, "Format: %s\n", formatName(match.GetFormat()))
	fmt.Fprintf(&b, "Scenario: %s\n%s\n\n", info.GetTitle(), info.GetBrief())
	fmt.Fprintf(&b, "Traffic: %d ticks (1 tick = 1 second), %d to %d requests per tick, shape %s, jitter up to %d%%, %d%% writes.\n",
		sc.GetTicks(), sc.GetBaseRps(), sc.GetPeakRps(), enumName(sc.GetShape().String(), "TRAFFIC_SHAPE_", "ramp"), sc.GetJitterPct(), sc.GetWritePct())
	fmt.Fprintf(&b, "Budget: %d units (0 means no cap).\n", sc.GetBudget())
	b.WriteString("Chaos this match will throw at you (timing and targets are random):\n")
	for _, k := range sc.GetChaos() {
		fmt.Fprintf(&b, "- %s\n", enumName(k.String(), "CHAOS_KIND_", "unknown"))
	}
	b.WriteString("\nParts (cost per replica, requests per tick per replica, added latency, read hit rate):\n")
	for _, k := range sim.Kinds() {
		if k == sim.KindClient {
			continue
		}
		capacity, lat, hit := sim.SpecOf(k)
		fmt.Fprintf(&b, "- %s: cost %d, capacity %d, latency %dms", k, sim.PriceOf(k), capacity, lat)
		if hit > 0 {
			fmt.Fprintf(&b, ", answers %d%% of reads", hit)
		}
		b.WriteString("\n")
	}
	fo, rb, cb := sim.ResiliencePrices()
	fmt.Fprintf(&b, "Resilience settings: failover costs %d, retry_backoff %d, circuit_breaker %d.\n", fo, rb, cb)
	return b.String()
}

func formatName(f arenav1.Format) string {
	if f == arenav1.Format_FORMAT_QUICK_BUILD {
		return "Quick Build (a single chain: client, then optional cdn, optional load_balancer, app_server, optional cache, then one sql_db or nosql_db; no queue, no forks)"
	}
	return "Blitz (free-form: forks, queues and two databases are allowed)"
}

// enumName turns CHAOS_KIND_NODE_CRASH into node_crash.
func enumName(s, prefix, unspecified string) string {
	s = strings.ToLower(strings.TrimPrefix(s, prefix))
	if s == "unspecified" || s == "" {
		return unspecified
	}
	return s
}
