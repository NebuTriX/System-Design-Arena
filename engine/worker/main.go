// Command worker reads simulation jobs from SQS and runs them with sim.
package main

import (
	"fmt"

	"arena/engine/sim"
)

func main() {
	fmt.Println("worker stub, sample score:", sim.Run(1, sim.Design{}).Score)
}
