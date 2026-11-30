package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"strings"
	"testing"

	"arena/engine/sim"
)

var update = flag.Bool("update", false, "rewrite testdata/sample_result.json")

// The output for the sample request is pinned. check-run.mjs compares the
// WASM build's output with this file byte for byte, so native and WASM agree.
func TestSampleResultGolden(t *testing.T) {
	in, err := os.ReadFile("testdata/sample_request.json")
	if err != nil {
		t.Fatal(err)
	}
	got := handle(in)
	if bytes.Contains(got, []byte(`"error"`)) {
		t.Fatalf("run failed: %s", got)
	}
	const golden = "testdata/sample_result.json"
	if *update {
		if err := os.WriteFile(golden, got, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatalf("%v (run with -update to create it)", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("output differs from %s; rerun with -update only if the change is deliberate", golden)
	}
}

// The response carries the same numbers as the engine's own run.
func TestResultMatchesEngine(t *testing.T) {
	res, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	if err != nil {
		t.Fatal(err)
	}
	in, _ := os.ReadFile("testdata/sample_request.json")
	var out struct {
		Seed    string `json:"seed"`
		Ticks   []json.RawMessage
		Events  []json.RawMessage
		Failure *json.RawMessage
		Summary struct{ Score, Cost int }
	}
	if err := json.Unmarshal(handle(in), &out); err != nil {
		t.Fatal(err)
	}
	if out.Summary.Score != res.Summary.Score || out.Summary.Cost != res.Summary.Cost {
		t.Errorf("summary score/cost = %d/%d, want %d/%d", out.Summary.Score, out.Summary.Cost, res.Summary.Score, res.Summary.Cost)
	}
	if len(out.Ticks) != len(res.Ticks) || len(out.Events) != len(res.Events) {
		t.Errorf("ticks/events = %d/%d, want %d/%d", len(out.Ticks), len(out.Events), len(res.Ticks), len(res.Events))
	}
	if (out.Failure == nil) != (res.Failure == nil) {
		t.Errorf("failure present = %v, want %v", out.Failure != nil, res.Failure != nil)
	}
	if out.Seed != "42" {
		t.Errorf("seed = %q, want \"42\"", out.Seed)
	}
}

func TestRunErrors(t *testing.T) {
	sample, _ := os.ReadFile("testdata/sample_request.json")
	overBudget := strings.Replace(string(sample), `"budget": 60`, `"budget": 5`, 1)
	badKind := strings.Replace(string(sample), "COMPONENT_KIND_CDN", "COMPONENT_KIND_TELEPORTER", 1)
	badSeed := strings.Replace(string(sample), `"seed": "42"`, `"seed": 42`, 1)
	for name, in := range map[string]string{
		"not json":     `{`,
		"no scenario":  `{"seed":"1","design":{"nodes":[]}}`,
		"over budget":  overBudget,
		"unknown kind": badKind,
		"numeric seed": badSeed,
	} {
		var e errorBody
		if err := json.Unmarshal(handle([]byte(in)), &e); err != nil || e.Error == "" {
			t.Errorf("%s: want an error response, got err=%v body=%+v", name, err, e)
			continue
		}
		if !e.Invalid {
			t.Errorf("%s: want invalid=true, got %+v", name, e)
		}
	}
}
