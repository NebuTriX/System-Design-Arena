package server

import (
	"testing"

	"arena/content"
)

// Previews must be able to run every scenario, so content limits stay inside
// the preview limits.
func TestContentFitsPreviewLimits(t *testing.T) {
	if content.MaxTicks > PreviewMaxTicks || content.MaxChaos > PreviewMaxChaos {
		t.Fatalf("content allows %d ticks and %d chaos; previews allow %d and %d",
			content.MaxTicks, content.MaxChaos, PreviewMaxTicks, PreviewMaxChaos)
	}
}
