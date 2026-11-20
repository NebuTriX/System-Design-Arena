// Package ai is the buildathon's Gemini layer. Gemini plays, attacks and
// coaches; it never scores. Everything it produces is parsed, validated and
// run through the simulator before a player sees a result.
package ai

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"google.golang.org/genai"
)

// Request is one call to a Gemini model.
type Request struct {
	// Pro picks the stronger model; otherwise the fast one.
	Pro    bool
	System string
	Prompt string
	// Schema, when set, makes the model answer with JSON matching it.
	Schema *genai.Schema
	// Think asks for a summary of the model's thinking alongside the answer.
	Think bool
}

// Response is the model's answer and, when asked for, its thought summary.
type Response struct {
	Text     string
	Thoughts string
}

// Model is a Gemini model, or a fake in tests.
type Model interface {
	Generate(ctx context.Context, r Request) (Response, error)
}

// Config is read from the environment. With AI_ENABLED unset the API runs
// exactly like main: no Gemini client is made.
type Config struct {
	Enabled bool
	// APIKey selects the Gemini API (AI Studio). Without it, Vertex AI is used
	// with Project and Location and the service's own credentials.
	APIKey    string
	Project   string
	Location  string
	FastModel string
	ProModel  string
	// DailyCap is the most Gemini requests one player may start in a day.
	DailyCap int
}

// ConfigFromEnv reads AI_ENABLED, GEMINI_API_KEY, GOOGLE_CLOUD_PROJECT,
// GOOGLE_CLOUD_LOCATION, GEMINI_MODEL_FAST, GEMINI_MODEL_PRO and AI_DAILY_CAP.
func ConfigFromEnv() Config {
	c := Config{
		Enabled:   os.Getenv("AI_ENABLED") == "true" || os.Getenv("AI_ENABLED") == "1",
		APIKey:    os.Getenv("GEMINI_API_KEY"),
		Project:   os.Getenv("GOOGLE_CLOUD_PROJECT"),
		Location:  envOr("GOOGLE_CLOUD_LOCATION", "global"),
		// Measured on the event key (2026-11-20): flash-lite answers in about 2 s;
		// 3.5 flash is stronger but took 30 to 90 s under load.
		FastModel: envOr("GEMINI_MODEL_FAST", "gemini-3.5-flash-lite"),
		ProModel:  envOr("GEMINI_MODEL_PRO", "gemini-3.5-flash"),
		DailyCap:  40,
	}
	if n, err := strconv.Atoi(os.Getenv("AI_DAILY_CAP")); err == nil && n > 0 {
		c.DailyCap = n
	}
	return c
}

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

// New makes a Gemini client from the config.
func New(ctx context.Context, c Config) (Agent, error) {
	cc := &genai.ClientConfig{}
	switch {
	case c.APIKey != "":
		cc.APIKey, cc.Backend = c.APIKey, genai.BackendGeminiAPI
	case c.Project != "":
		cc.Project, cc.Location, cc.Backend = c.Project, c.Location, genai.BackendVertexAI
	default:
		return nil, errors.New("ai: set GEMINI_API_KEY, or GOOGLE_CLOUD_PROJECT for Vertex AI")
	}
	client, err := genai.NewClient(ctx, cc)
	if err != nil {
		return nil, err
	}
	return &gemini{client: client, fast: c.FastModel, pro: c.ProModel}, nil
}

type gemini struct {
	client    *genai.Client
	fast, pro string
}

func (g *gemini) model(pro bool) string {
	if pro {
		return g.pro
	}
	return g.fast
}

func (g *gemini) Generate(ctx context.Context, r Request) (Response, error) {
	cfg := &genai.GenerateContentConfig{}
	if r.System != "" {
		cfg.SystemInstruction = genai.NewContentFromText(r.System, genai.RoleUser)
	}
	if r.Schema != nil {
		cfg.ResponseMIMEType = "application/json"
		cfg.ResponseSchema = r.Schema
	}
	if r.Think {
		cfg.ThinkingConfig = &genai.ThinkingConfig{IncludeThoughts: true}
	}
	resp, err := g.generate(ctx, g.model(r.Pro), genai.Text(r.Prompt), cfg)
	if err != nil {
		return Response{}, err
	}
	var out Response
	text, thoughts := splitParts(resp)
	out.Text, out.Thoughts = text, thoughts
	if out.Text == "" {
		return Response{}, errors.New("ai: empty answer from the model")
	}
	return out, nil
}

// Waits before retrying a busy model: Gemini answers 503 or 429 under load
// spikes, which usually pass within seconds.
var retryWaits = []time.Duration{2 * time.Second, 5 * time.Second, 10 * time.Second}

func (g *gemini) generate(ctx context.Context, model string, contents []*genai.Content, cfg *genai.GenerateContentConfig) (*genai.GenerateContentResponse, error) {
	for attempt := 0; ; attempt++ {
		resp, err := g.client.Models.GenerateContent(ctx, model, contents, cfg)
		if err == nil || !transient(err) || attempt == len(retryWaits) {
			return resp, err
		}
		select {
		case <-time.After(retryWaits[attempt]):
		case <-ctx.Done():
			return nil, err
		}
	}
}

func transient(err error) bool {
	var apiErr genai.APIError
	if errors.As(err, &apiErr) {
		return apiErr.Code == 429 || apiErr.Code == 500 || apiErr.Code == 503
	}
	var p *genai.APIError
	if errors.As(err, &p) {
		return p.Code == 429 || p.Code == 500 || p.Code == 503
	}
	return false
}

// splitParts separates the answer from the thought summary.
func splitParts(resp *genai.GenerateContentResponse) (text, thoughts string) {
	if resp == nil || len(resp.Candidates) == 0 || resp.Candidates[0].Content == nil {
		return "", ""
	}
	var t, th strings.Builder
	for _, p := range resp.Candidates[0].Content.Parts {
		if p == nil || p.Text == "" {
			continue
		}
		if p.Thought {
			th.WriteString(p.Text)
		} else {
			t.WriteString(p.Text)
		}
	}
	return t.String(), strings.TrimSpace(th.String())
}

// ErrCapped means the player has used their Gemini requests for today.
var ErrCapped = errors.New("ai: daily limit reached")

// Cap counts Gemini requests per player per day (UTC), in memory.
type Cap struct {
	max int
	now func() time.Time
	mu  sync.Mutex
	day string
	n   map[string]int
}

func NewCap(max int) *Cap { return &Cap{max: max, now: time.Now, n: map[string]int{}} }

// Allow counts one request for player and reports whether it is within the cap.
func (c *Cap) Allow(player string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if d := c.now().UTC().Format("2006-01-02"); d != c.day {
		c.day, c.n = d, map[string]int{}
	}
	if c.n[player] >= c.max {
		return false
	}
	c.n[player]++
	return true
}

// Fake is a Model for tests: it answers with Fn.
type Fake struct {
	Fn      func(Request) (Response, error)
	AgentFn func(context.Context, AgentRequest) (Response, error)
	mu    sync.Mutex
	Calls []Request
}

func (f *Fake) Generate(_ context.Context, r Request) (Response, error) {
	f.mu.Lock()
	f.Calls = append(f.Calls, r)
	f.mu.Unlock()
	return f.Fn(r)
}

// CallCount is how many requests the fake has answered.
func (f *Fake) CallCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.Calls)
}
