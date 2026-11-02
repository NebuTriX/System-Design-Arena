// Command wasm is the TinyGo build of the simulator for instant web previews.
// Previews are never ranked; the server result is authoritative.
//
// For now it prints the fingerprint of the sample run so check.mjs can prove
// the WASM build matches the native one. Browser exports come with the API.
//
// Build: tinygo build -o sim.wasm -target wasip1 .
package main

import (
	"fmt"

	"arena/engine/sim"
)

func main() {
	res, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	if err != nil {
		fmt.Println("error:", err)
		return
	}
	fmt.Printf("%016x\n", res.Fingerprint())
}
