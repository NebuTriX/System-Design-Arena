// Command wasm is the TinyGo build of the simulator for instant web previews.
// Previews are never ranked; the server result is authoritative.
//
// Build: tinygo build -o sim.wasm -target wasm .
package main

import "arena/engine/sim"

func main() {
	_ = sim.Run(1, sim.Design{})
}
