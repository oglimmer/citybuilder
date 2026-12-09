# CityBuilder v2: Go server + built web client in one small image.
# Both build stages run on the build machine and cross-compile, so an arm64 image builds fast on any host.
FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS server
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY server/ ./
RUN go test ./... && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /citybuilder .
RUN mkdir /data # empty, copied below with the nonroot owner so a fresh volume is writable

# Distroless: no shell, runs as uid 65532. Saved games go to /data (a volume).
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /citybuilder /app/citybuilder
COPY --from=web /web/dist /app/web
COPY --from=server --chown=65532:65532 /data /data
EXPOSE 8080
ENTRYPOINT ["/app/citybuilder", "-addr", ":8080", "-web", "/app/web", "-data", "/data"]
