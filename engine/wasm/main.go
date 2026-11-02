// Command wasm is the TinyGo build of the simulator for instant web previews.
// Previews are never ranked; the server result is authoritative.
//
// Build: tinygo build -o sim.wasm -target wasm .
package main

import "arena/engine/sim"

func main() {
	design := sim.Design{
		Nodes: []sim.Node{
			{ID: "client", Kind: sim.KindClient, Replicas: 1},
			{ID: "app", Kind: sim.KindAppServer, Replicas: 1},
		},
		Edges: []sim.Edge{{From: "client", To: "app"}},
	}
	_, _ = sim.Run(1, sim.Scenario{Ticks: 1, BaseRPS: 1, PeakRPS: 1}, design)
}
