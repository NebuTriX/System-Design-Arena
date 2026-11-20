package ai

import (
	"context"
	"errors"
	"fmt"

	"google.golang.org/genai"
)

// Tool is a function Gemini may call during an agent run.
type Tool struct {
	Name        string
	Description string
	Params      *genai.Schema
	// Run answers one call. An error is reported back to the model, which may
	// try again; it does not end the run.
	Run func(ctx context.Context, args map[string]any) (map[string]any, error)
}

// AgentRequest is a conversation in which Gemini may call tools before it
// gives its final answer.
type AgentRequest struct {
	Pro    bool
	System string
	Prompt string
	Tools  []Tool
	// MaxCalls caps tool calls; past it, calls are refused and the model is told
	// to answer.
	MaxCalls int
}

// Agent is a Model that can also run tool-calling conversations.
type Agent interface {
	Model
	Run(ctx context.Context, r AgentRequest) (Response, error)
}

// Bound on model turns, so a model that keeps calling refused tools still ends.
const maxTurns = 10

func (g *gemini) Run(ctx context.Context, r AgentRequest) (Response, error) {
	byName := map[string]Tool{}
	var decls []*genai.FunctionDeclaration
	for _, t := range r.Tools {
		byName[t.Name] = t
		decls = append(decls, &genai.FunctionDeclaration{Name: t.Name, Description: t.Description, Parameters: t.Params})
	}
	cfg := &genai.GenerateContentConfig{Tools: []*genai.Tool{{FunctionDeclarations: decls}}}
	if r.System != "" {
		cfg.SystemInstruction = genai.NewContentFromText(r.System, genai.RoleUser)
	}
	contents := []*genai.Content{genai.NewContentFromText(r.Prompt, genai.RoleUser)}
	calls := 0
	for turn := 0; turn < maxTurns; turn++ {
		resp, err := g.client.Models.GenerateContent(ctx, g.model(r.Pro), contents, cfg)
		if err != nil {
			return Response{}, err
		}
		if len(resp.Candidates) == 0 || resp.Candidates[0].Content == nil {
			return Response{}, errors.New("ai: empty answer from the model")
		}
		// The model's turn goes back as it came, thought signatures included.
		contents = append(contents, resp.Candidates[0].Content)
		fcs := resp.FunctionCalls()
		if len(fcs) == 0 {
			text, thoughts := splitParts(resp)
			if text == "" {
				return Response{}, errors.New("ai: the model gave no final answer")
			}
			return Response{Text: text, Thoughts: thoughts}, nil
		}
		var parts []*genai.Part
		for _, fc := range fcs {
			out := map[string]any{}
			tool, ok := byName[fc.Name]
			switch {
			case !ok:
				out["error"] = fmt.Sprintf("there is no tool %q", fc.Name)
			case calls >= r.MaxCalls:
				out["error"] = "no more tool calls are allowed; give your final answer now"
			default:
				calls++
				res, err := tool.Run(ctx, fc.Args)
				if err != nil {
					out["error"] = err.Error()
				} else {
					out = res
				}
			}
			parts = append(parts, &genai.Part{FunctionResponse: &genai.FunctionResponse{ID: fc.ID, Name: fc.Name, Response: out}})
		}
		contents = append(contents, &genai.Content{Role: genai.RoleUser, Parts: parts})
	}
	return Response{}, errors.New("ai: the agent did not finish")
}

// Run on the fake hands the request to AgentFn, which may call the tools
// itself to act out a model.
func (f *Fake) Run(ctx context.Context, r AgentRequest) (Response, error) {
	f.mu.Lock()
	f.Calls = append(f.Calls, Request{Pro: r.Pro, System: r.System, Prompt: r.Prompt})
	fn := f.AgentFn
	f.mu.Unlock()
	if fn == nil {
		return Response{}, errors.New("ai: fake has no AgentFn")
	}
	return fn(ctx, r)
}
