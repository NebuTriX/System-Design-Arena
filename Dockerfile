# One container for the whole game (buildathon deploy on Cloud Run): the Go API
# in in-memory mode with its in-process worker, serving the built apps/play
# under /play/. Build from the repo root: docker build -t arena .

# --- 1. Code generation and the web app -------------------------------------
FROM node:24-bookworm-slim AS web
ARG PNPM_VERSION=12.16.1
ARG BUF_VERSION=1.75.0
# The slim image has no CA bundle, and buf needs one to reach buf.build over TLS.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
# buf's remote plugins (pinned in proto/buf.gen.yaml) need network access to buf.build.
RUN npm install -g pnpm@${PNPM_VERSION} @bufbuild/buf@${BUF_VERSION}
WORKDIR /src
COPY . .
# Only the play app and the workspace packages it uses; mobile and site are not needed.
RUN pnpm install --frozen-lockfile --filter "@arena/play..."
# Generated code is not committed: Go (apps/api/gen) and TS (packages/core/src/gen).
RUN pnpm gen
# No VITE_API_URL: the build calls the origin it is served from.
RUN pnpm --filter @arena/play build

# --- 2. The API binary -------------------------------------------------------
FROM golang:1.25.4-bookworm AS api
WORKDIR /src
# Every module in go.work must be present for workspace mode.
COPY go.work ./
COPY engine/sim engine/sim
COPY engine/worker engine/worker
COPY engine/wasm engine/wasm
COPY content content
COPY apps/api apps/api
COPY --from=web /src/apps/api/gen apps/api/gen
RUN go mod download
# timetzdata embeds the zone database (Daily Outage and Showdown run on India time).
RUN CGO_ENABLED=0 go build -trimpath -tags timetzdata -ldflags="-s -w" -o /out/api arena/apps/api

# --- 3. Runtime --------------------------------------------------------------
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=api /out/api /app/api
COPY --from=web /src/apps/play/dist /app/static
ENV STATIC_DIR=/app/static
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/app/api"]
