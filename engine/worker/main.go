// Command worker reads simulation jobs from SQS and runs them with sim.
package main

import (
	"fmt"

	"arena/engine/sim"
)

func main() {
	design := sim.Design{
		Nodes: []sim.Node{
			{ID: "client", Kind: sim.KindClient, Replicas: 1},
			{ID: "app", Kind: sim.KindAppServer, Replicas: 2},
			{ID: "db", Kind: sim.KindNoSQLDB, Replicas: 1},
		},
		Edges: []sim.Edge{{From: "client", To: "app"}, {From: "app", To: "db"}},
	}
	res, err := sim.Run(1, sim.Scenario{Ticks: 10, BaseRPS: 100, PeakRPS: 300, JitterPct: 5}, design)
	fmt.Println("worker stub, sample score:", res.Summary.Score, "err:", err)
}
