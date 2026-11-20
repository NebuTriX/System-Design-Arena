package ai_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/ai"
)

func TestSketchReadsADesignFromThePhoto(t *testing.T) {
	photo := ai.Blob{Data: []byte{0xff, 0xd8}, MIME: "image/jpeg"}
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) {
		if len(r.Images) != 1 || r.Images[0].MIME != "image/jpeg" {
			t.Errorf("the photo should go to the model: %+v", r.Images)
		}
		return ai.Response{Text: fork}, nil
	}}
	out, err := ai.NewStudio(fake, ai.NewCap(5), quiet).Sketch(context.Background(), "p1", photo, arenav1.Format_FORMAT_BLITZ)
	if err != nil {
		t.Fatal(err)
	}
	if len(out.GetDesign().GetNodes()) != 4 || out.GetCost() == 0 || out.GetNotes() == "" {
		t.Fatalf("sketch = %+v", out)
	}
	// A fork is not a Quick Build chain: Gemini gets one retry with the reason.
	fake.Calls = nil
	if _, err := ai.NewStudio(fake, ai.NewCap(5), quiet).Sketch(context.Background(), "p1", photo, arenav1.Format_FORMAT_QUICK_BUILD); err == nil {
		t.Fatal("a forked sketch must not pass as Quick Build")
	}
	if fake.CallCount() != 2 || !strings.Contains(fake.Calls[1].Prompt, "rejected") {
		t.Fatalf("want a retry quoting the problem, got %d calls", fake.CallCount())
	}
}

func TestShareCardUsesRealScores(t *testing.T) {
	sub, match := scoredRun(t)
	sub.Showdown = &arenav1.Showdown{
		Opponent: &arenav1.Opponent{Name: "Gemini Staff"}, Outcome: arenav1.Outcome_OUTCOME_LOSS,
		OpponentResult: &arenav1.SimResult{Summary: &arenav1.Summary{Score: 900}},
	}
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) {
		if !r.ImageOut || !strings.Contains(r.Prompt, "LOSS vs Gemini Staff") {
			t.Errorf("card prompt = %q", r.Prompt)
		}
		return ai.Response{Image: &ai.Blob{Data: []byte("png"), MIME: "image/png"}}, nil
	}}
	studio := ai.NewStudio(fake, ai.NewCap(5), quiet)
	card, err := studio.ShareCard(context.Background(), sub, match)
	if err != nil {
		t.Fatal(err)
	}
	if string(card.GetImage()) != "png" || !strings.Contains(card.GetCaption(), "lost to Gemini Staff") || !strings.Contains(card.GetCaption(), "to 900") {
		t.Fatalf("card = %q", card.GetCaption())
	}
	if again, _ := studio.ShareCard(context.Background(), sub, match); again != card || fake.CallCount() != 1 {
		t.Fatal("cards should be cached per submission")
	}
}

func TestDefendNeverScores(t *testing.T) {
	sub, match := scoredRun(t)
	fake := &ai.Fake{Fn: func(r ai.Request) (ai.Response, error) {
		if len(r.Images) != 1 || !strings.Contains(r.Prompt, "Interviewer: Why SQL?") {
			t.Errorf("audio and history should reach the model")
		}
		return ai.Response{Text: `{"transcript":"I used one database.","feedback":"Clear path, but no replica.","follow_up":"What happens when the database fails?"}`}, nil
	}}
	out, err := ai.NewStudio(fake, ai.NewCap(5), quiet).Defend(context.Background(), sub, match,
		ai.Blob{Data: []byte("ogg"), MIME: "audio/webm"}, []*arenav1.DefenceTurn{{Question: "Why SQL?", Answer: "It is cheap."}})
	if err != nil {
		t.Fatal(err)
	}
	if out.GetFollowUp() == "" || out.GetTranscript() == "" {
		t.Fatalf("defence = %+v", out)
	}
	capped := ai.NewStudio(fake, ai.NewCap(0), quiet)
	if _, err := capped.Defend(context.Background(), sub, match, ai.Blob{}, nil); !errors.Is(err, ai.ErrCapped) {
		t.Fatalf("over the cap: %v", err)
	}
}
