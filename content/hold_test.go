package content

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"testing"

	"arena/engine/sim"
)

var updateHold = flag.Bool("update-hold", false, "regenerate reddit/days.json")

// The design space is every slot combination, each a valid design.
func TestAllSlots(t *testing.T) {
	all := AllSlots()
	if want := 2 * 2 * slotsMaxApp * 2 * 2 * slotsMaxDB * 2 * 2 * 2; len(all) != want {
		t.Fatalf("%d designs, want %d", len(all), want)
	}
	for _, s := range all {
		if err := s.Design().Validate(); err != nil {
			t.Fatalf("%+v: %v", s, err)
		}
	}
}

// A full Quick Build design matches slots.ts node for node.
func TestHoldSlotsDesign(t *testing.T) {
	d := HoldSlots{CDN: true, LB: true, AppReplicas: 3, Cache: true, DB: "nosql", DBReplicas: 2, Failover: true}.Design()
	ids := ""
	for _, n := range d.Nodes {
		ids += n.ID + " "
	}
	if ids != "client cdn lb app cache db " || d.Nodes[5].Kind != sim.KindNoSQLDB || d.Nodes[3].Replicas != 3 {
		t.Errorf("nodes = %+v", d.Nodes)
	}
	if len(d.Edges) != 5 || d.Edges[0] != (sim.Edge{From: "client", To: "cdn"}) || d.Edges[4] != (sim.Edge{From: "cache", To: "db"}) {
		t.Errorf("edges = %+v", d.Edges)
	}
}

// reddit/days.json is what the calendar generates today, so a scenario or
// engine change that moves par cannot ship silently. -short skips the sweep.
func TestHoldCalendar(t *testing.T) {
	if testing.Short() && !*updateHold {
		t.Skip("sweeps every design for every day")
	}
	c := mustCatalog(t)
	days, err := c.HoldCalendar(HoldDays)
	if err != nil {
		t.Fatal(err)
	}
	got, err := json.MarshalIndent(days, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	const file = "reddit/days.json"
	if *updateHold {
		if err := os.MkdirAll("reddit", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, got, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("%v (run with -update-hold to create it)", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s is stale: rerun go test arena/content -run TestHoldCalendar -update-hold", file)
	}
	for _, d := range days {
		t.Logf("#%d %s %-14s par %4d median %4d bare %4d near-par %3d of %4d", d.Number, d.Date, d.ScenarioID, d.Par, d.Median, d.Bare, d.NearPar, d.Affordable)
	}
}
