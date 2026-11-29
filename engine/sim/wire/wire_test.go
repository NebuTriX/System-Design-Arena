package wire

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"arena/engine/sim"
)

const sampleRequest = "../../wasm/testdata/sample_request.json"

// The sample request is sim.SampleSeed/SampleScenario/SampleDesign in proto
// JSON, so decoding it must give exactly the engine's fixture.
func TestDecodeSampleRequest(t *testing.T) {
	in, err := os.ReadFile(sampleRequest)
	if err != nil {
		t.Fatal(err)
	}
	seed, s, d, err := DecodeRequest(in)
	if err != nil {
		t.Fatal(err)
	}
	if seed != sim.SampleSeed {
		t.Errorf("seed = %d, want %d", seed, sim.SampleSeed)
	}
	if !reflect.DeepEqual(s, sim.SampleScenario()) {
		t.Errorf("scenario = %+v, want %+v", s, sim.SampleScenario())
	}
	if !reflect.DeepEqual(d, sim.SampleDesign()) {
		t.Errorf("design = %+v, want %+v", d, sim.SampleDesign())
	}
}

// MarshalScenario and MarshalDesign write what DecodeRequest reads.
func TestMarshalRoundTrip(t *testing.T) {
	for _, shape := range sim.Shapes() {
		s := sim.SampleScenario()
		s.Shape = shape
		sj, err := MarshalScenario(s)
		if err != nil {
			t.Fatal(err)
		}
		dj, err := MarshalDesign(sim.SampleDesign())
		if err != nil {
			t.Fatal(err)
		}
		req := `{"seed":"7","scenario":` + string(sj) + `,"design":` + string(dj) + `}`
		seed, gotS, gotD, err := DecodeRequest([]byte(req))
		if err != nil {
			t.Fatalf("shape %q: %v", shape, err)
		}
		if seed != 7 || !reflect.DeepEqual(gotS, s) || !reflect.DeepEqual(gotD, sim.SampleDesign()) {
			t.Errorf("shape %q: round trip changed the input:\n%+v\n%+v", shape, gotS, gotD)
		}
	}
}

// The price list matches the engine's numbers for every kind, in order.
func TestPrices(t *testing.T) {
	data, err := EncodePrices()
	if err != nil {
		t.Fatal(err)
	}
	var p wirePrices
	if err := json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.Components) != len(sim.Kinds()) {
		t.Fatalf("components = %d, want %d", len(p.Components), len(sim.Kinds()))
	}
	for i, m := range kindNames {
		c := p.Components[i]
		capacity, _, _ := sim.SpecOf(m.sim)
		if c.Kind != m.wire || c.PerReplica != sim.PriceOf(m.sim) || c.Capacity != capacity {
			t.Errorf("component %d = %+v, want kind %s price %d capacity %d", i, c, m.wire, sim.PriceOf(m.sim), capacity)
		}
	}
	f, r, b := sim.ResiliencePrices()
	if p.Failover != f || p.RetryBackoff != r || p.CircuitBreaker != b {
		t.Errorf("resilience prices = %d/%d/%d, want %d/%d/%d", p.Failover, p.RetryBackoff, p.CircuitBreaker, f, r, b)
	}
}

// Every enum name used here must exist in proto/arena/v1/sim.proto, so the
// hand-written proto JSON stays in step with the contract.
func TestEnumNamesExistInProto(t *testing.T) {
	src, err := os.ReadFile("../../../proto/arena/v1/sim.proto")
	if err != nil {
		t.Fatal(err)
	}
	proto := string(src)
	var names []string
	for _, m := range kindNames {
		names = append(names, m.wire)
	}
	for _, m := range chaosNames {
		names = append(names, m.wire)
	}
	for _, m := range shapeNames {
		names = append(names, m.wire)
	}
	for _, m := range reviewNames {
		names = append(names, m.wire)
	}
	names = append(names, "HEALTH_OK", "HEALTH_WARN", "HEALTH_FAIL", "FAILURE_REASON_OVERLOAD", "FAILURE_REASON_DEAD_END")
	for _, n := range names {
		if !strings.Contains(proto, "  "+n+" = ") {
			t.Errorf("%s is not a value in sim.proto", n)
		}
	}
	if len(kindNames) != len(sim.Kinds()) || len(chaosNames) != len(sim.ChaosKinds()) || len(shapeNames) != len(sim.Shapes()) {
		t.Errorf("enum tables out of step with the engine: kinds %d/%d chaos %d/%d shapes %d/%d",
			len(kindNames), len(sim.Kinds()), len(chaosNames), len(sim.ChaosKinds()), len(shapeNames), len(sim.Shapes()))
	}
}
