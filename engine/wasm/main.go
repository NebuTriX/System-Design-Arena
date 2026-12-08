// Command wasm is the TinyGo build of the simulator. Web previews are never
// ranked. The Reddit game's Devvit server runs it authoritatively for its own
// results; native Go and WASM give byte-identical output.
//
// With no arguments it prints the fingerprint of the sample run, so check.mjs
// can prove the WASM build matches the native one. With the argument "run" it
// reads an arena.v1.SimRequest as proto JSON on stdin and prints the
// arena.v1.SimResult as proto JSON on stdout (see engine/sim/wire), or
// {"error": "...", "invalid": true|false} when the run fails. With "prices" it
// prints the engine's arena.v1.Prices, the same list the Go API publishes.
//
// Build: tinygo build -o sim.wasm -target wasip1 .
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"arena/engine/sim"
	"arena/engine/sim/wire"
)

// errorBody is what the module prints when a request cannot be run. It is not
// a proto message: the caller checks for "error" before parsing a SimResult.
type errorBody struct {
	Error   string `json:"error"`
	Invalid bool   `json:"invalid"`
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "prices" {
		out, err := wire.EncodePrices()
		if err != nil {
			out = errorJSON(err)
		}
		os.Stdout.Write(out)
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "run" {
		in, err := io.ReadAll(os.Stdin)
		if err != nil {
			os.Stdout.Write(errorJSON(err))
			return
		}
		os.Stdout.Write(handle(in))
		return
	}
	res, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	if err != nil {
		fmt.Println("error:", err)
		return
	}
	fmt.Printf("%016x\n", res.Fingerprint())
}

// handle runs one request and returns the response body. It is the whole
// behaviour of "run", shared by the native tests and the WASM build.
func handle(in []byte) []byte {
	seed, s, d, err := wire.DecodeRequest(in)
	if err != nil {
		return errorJSON(err)
	}
	res, err := sim.Run(seed, s, d)
	if err != nil {
		return errorJSON(err)
	}
	out, err := wire.EncodeResult(res, s, d)
	if err != nil {
		return errorJSON(err)
	}
	return out
}

func errorJSON(err error) []byte {
	out, _ := json.Marshal(errorBody{Error: err.Error(), Invalid: errors.Is(err, sim.ErrInvalid)})
	return out
}
