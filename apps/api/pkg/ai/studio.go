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
	"arena/engine/sim"
)

//go:embed prompts/sketch.md
var sketchSystem string

//go:embed prompts/defence.md
var defenceSystem string

const studioTimeout = 60 * time.Second

// Studio holds the Gemini features around a match that are not the opponent,
// coach or red team: sketch to design, the share card and voice defence.
type Studio struct {
	model Model
	cap   *Cap
	log   *slog.Logger

	mu    sync.Mutex
	cards map[string]*arenav1.GetShareCardResponse
}

func NewStudio(m Model, c *Cap, log *slog.Logger) *Studio {
	return &Studio{model: m, cap: c, log: log, cards: map[string]*arenav1.GetShareCardResponse{}}
}

// Sketch reads a photo of a hand-drawn architecture into a design. The design
// is checked like a submission, except the budget: the builder shows the cost
// and the player trims it.
func (s *Studio) Sketch(ctx context.Context, player string, img Blob, format arenav1.Format) (*arenav1.SketchToDesignResponse, error) {
	if !s.cap.Allow(player) {
		return nil, ErrCapped
	}
	ctx, cancel := context.WithTimeout(ctx, studioTimeout)
	defer cancel()
	prompt := "Read this sketch into a design for " + formatName(format) + "."
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		p := prompt
		var bad *invalidDesign
		if errors.As(lastErr, &bad) {
			p += "\n\nYour previous answer was rejected: " + bad.Error() + "\nReturn a corrected design."
		}
		resp, err := s.model.Generate(ctx, Request{Pro: true, System: sketchSystem, Prompt: p, Schema: designSchema, Images: []Blob{img}})
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			lastErr = err
			continue
		}
		d, notes, err := ParseDesign(resp.Text, format, 0)
		if err != nil {
			lastErr = &invalidDesign{err}
			continue
		}
		sd, err := simconv.DesignFromProto(d)
		if err != nil {
			return nil, err
		}
		return &arenav1.SketchToDesignResponse{Design: d, Notes: notes, Cost: int32(sim.Cost(sd))}, nil
	}
	return nil, lastErr
}

// ShareCard asks Nano Banana for a square card for a scored submission. The
// numbers on it and in the caption are the simulator's.
func (s *Studio) ShareCard(ctx context.Context, sub *arenav1.Submission, match *arenav1.Match) (*arenav1.GetShareCardResponse, error) {
	s.mu.Lock()
	if hit, ok := s.cards[sub.GetId()]; ok {
		s.mu.Unlock()
		return hit, nil
	}
	s.mu.Unlock()
	if !s.cap.Allow(sub.GetPlayerId()) {
		return nil, ErrCapped
	}
	design, err := simconv.DesignFromProto(sub.GetDesign())
	if err != nil {
		return nil, err
	}
	headline, caption := cardText(sub, match)
	ctx, cancel := context.WithTimeout(ctx, studioTimeout)
	defer cancel()
	resp, err := s.model.Generate(ctx, Request{ImageOut: true, Prompt: cardPrompt(headline, sub, match, design)})
	if err != nil {
		return nil, err
	}
	out := &arenav1.GetShareCardResponse{Image: resp.Image.Data, MimeType: resp.Image.MIME, Caption: caption}
	s.mu.Lock()
	s.cards[sub.GetId()] = out
	s.mu.Unlock()
	return out, nil
}

// cardText is the card's headline and the post's caption, from the results.
func cardText(sub *arenav1.Submission, match *arenav1.Match) (headline, caption string) {
	mine := sub.GetResult().GetSummary().GetScore()
	title := match.GetScenarioInfo().GetTitle()
	sd := sub.GetShowdown()
	if sd.GetOpponent() == nil {
		headline = fmt.Sprintf("%d / 1000", mine)
		caption = fmt.Sprintf("My system scored %d/1000 on %q in System Design Arena. Same traffic, same chaos, fair fight.", mine, title)
		return headline, caption
	}
	opp, theirs := sd.GetOpponent().GetName(), sd.GetOpponentResult().GetSummary().GetScore()
	verb, word := "played", "MATCH"
	switch sd.GetOutcome() {
	case arenav1.Outcome_OUTCOME_WIN:
		verb, word = "beat", "WIN"
	case arenav1.Outcome_OUTCOME_LOSS:
		verb, word = "lost to", "LOSS"
	case arenav1.Outcome_OUTCOME_DRAW:
		verb, word = "drew with", "DRAW"
	}
	headline = word + " vs " + opp
	caption = fmt.Sprintf("I %s %s at system design: %d to %d on %q in System Design Arena. Same seed, same chaos; a deterministic simulator judged it.", verb, opp, mine, theirs, title)
	if rc := sd.GetRating(); rc != nil {
		caption += fmt.Sprintf(" Rating %d → %d.", rc.GetBefore(), rc.GetAfter())
	}
	return headline, caption
}

func cardPrompt(headline string, sub *arenav1.Submission, match *arenav1.Match, d sim.Design) string {
	var parts []string
	for _, n := range d.Nodes {
		if n.Kind == sim.KindClient {
			continue
		}
		w := kindWords[n.Kind]
		if n.Replicas > 1 {
			w = fmt.Sprintf("%d %s", n.Replicas, w)
		}
		parts = append(parts, w)
	}
	score := fmt.Sprintf("%d", sub.GetResult().GetSummary().GetScore())
	if sd := sub.GetShowdown(); sd.GetOpponent() != nil {
		score = fmt.Sprintf("%d vs %d", sub.GetResult().GetSummary().GetScore(), sd.GetOpponentResult().GetSummary().GetScore())
	}
	return fmt.Sprintf(`A square 1080x1080 social media card for a competitive system design game called "System Design Arena".
Style: flat, modern, dark UI. Background near-black (#0B0D12), panels slightly lighter (#13161D), one violet accent (#8B5CF6), cyan glowing lines for traffic (#22D3EE). No photos, no people, no logos of real companies.
Text on the card, spelled exactly, large and legible:
- Top: "System Design Arena"
- Headline: %q
- Score: %q
- Small line: %q
Centre: a clean stylised architecture diagram flowing left to right through: %s, with glowing traffic lines between them. Keep text minimal: only the lines above.`,
		headline, score, match.GetScenarioInfo().GetTitle(), strings.Join(parts, ", "))
}

type wireDefence struct {
	Transcript string `json:"transcript"`
	Feedback   string `json:"feedback"`
	FollowUp   string `json:"follow_up"`
}

var defenceSchema = &genai.Schema{
	Type:     genai.TypeObject,
	Required: []string{"transcript", "feedback", "follow_up"},
	Properties: map[string]*genai.Schema{
		"transcript": {Type: genai.TypeString, Description: "What the player said, cleaned of filler words."},
		"feedback":   {Type: genai.TypeString, Description: "Two or three sentences: what was strong, what was missing, tied to the simulator's results."},
		"follow_up":  {Type: genai.TypeString, Description: "One interview question that probes the weakest part of their reasoning."},
	},
}

// Defend hears the player explain their design aloud and answers like an
// interviewer: feedback and one follow-up question. It never scores.
func (s *Studio) Defend(ctx context.Context, sub *arenav1.Submission, match *arenav1.Match, audio Blob, history []*arenav1.DefenceTurn) (*arenav1.DefendResponse, error) {
	if !s.cap.Allow(sub.GetPlayerId()) {
		return nil, ErrCapped
	}
	design, err := simconv.DesignFromProto(sub.GetDesign())
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	info, sc := match.GetScenarioInfo(), match.GetScenario()
	fmt.Fprintf(&b, "Scenario: %s. %s\nTraffic %d to %d requests per tick, %d%% writes, budget %d.\n\n", info.GetTitle(), info.GetBrief(), sc.GetBaseRps(), sc.GetPeakRps(), sc.GetWritePct(), sc.GetBudget())
	b.WriteString("The player's design:\n" + describeDesign(design) + "\nHow the simulator scored it:\n" + describeRun(sub.GetResult(), design))
	if len(history) > 0 {
		b.WriteString("\nThe interview so far:\n")
		for _, t := range history {
			if t.GetAnswer() == "" {
				fmt.Fprintf(&b, "Interviewer: %s\n", t.GetQuestion())
				continue
			}
			fmt.Fprintf(&b, "Interviewer: %s\nPlayer: %s\n", t.GetQuestion(), t.GetAnswer())
		}
		b.WriteString("\nThe attached audio is the player's answer to the last question.")
	} else {
		b.WriteString("\nThe attached audio is the player explaining their design.")
	}
	ctx, cancel := context.WithTimeout(ctx, studioTimeout)
	defer cancel()
	resp, err := s.model.Generate(ctx, Request{System: defenceSystem, Prompt: b.String(), Schema: defenceSchema, Images: []Blob{audio}})
	if err != nil {
		return nil, err
	}
	var w wireDefence
	if err := json.Unmarshal([]byte(strings.TrimSpace(resp.Text)), &w); err != nil {
		return nil, fmt.Errorf("defence answer is not JSON: %w", err)
	}
	return &arenav1.DefendResponse{Transcript: strings.TrimSpace(w.Transcript), Feedback: strings.TrimSpace(w.Feedback), FollowUp: strings.TrimSpace(w.FollowUp)}, nil
}
