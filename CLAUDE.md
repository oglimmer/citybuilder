# CLAUDE.md

Two versions of the game live here:

- `v2/` — active. Go server (`v2/server`, rules in `v2/server/game`, stdlib only) and a Three.js + Vite client (`v2/web`). Commands and layout: `v2/README.md`.
- `v1/` — the old Node.js version, kept for reference. Its rules were ported to `v2/server/game`. Details: `v1/CLAUDE.md`.

v2 rules:
- `v2/server/game` holds all game rules and no network code. Run `cd v2/server && go test ./...` after changing it.
- Asset generation costs money (Seedream images, Tripo models): no automatic retries, at most 10 Tripo models per run, every paid call logged in `v2/web/pipeline/costs.csv`. Ask Oli before a batch of more than 10.
- API keys live in `v2/web/.env` only; never commit or print them.
