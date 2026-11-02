// Command worker reads simulation jobs from SQS and runs them with sim.
package main

import (
	"fmt"

	"arena/engine/sim"
)

func main() {
	res, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	fmt.Printf("worker stub: sample fingerprint %016x score %d err %v\n", res.Fingerprint(), res.Summary.Score, err)
}
