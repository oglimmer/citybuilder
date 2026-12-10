# CityBuilder v2

Go server + Three.js web client. Rules ported from the old Node.js game (`../server`).

## Run

```bash
cd web && npm install && npm run build      # build the client once
cd ../server && go run . -addr :8080         # open http://localhost:8080
                                             # games are saved in server/data/ (flag -data)
```

## Develop

```bash
cd server && go run .                        # API on :8080
cd web && npm run dev                        # client on :5173, proxies /api
cd server && go test ./...                   # rule tests
```

## Layout

- `server/game/` — all game rules (cards, board, turns, auction). No network code.
- `server/main.go` — HTTP API. Actions: `POST /api/action`. State: `GET /api/events` (Server-Sent Events, one full per-player snapshot per change).
- `web/src/scene.js` — 3D board. Buildings are boxes now; replace `makeMesh()` with models later.
- `web/src/main.js` — lobby, HUD, cards, input.

## 3D models

20 building models (Tripo), loaded through `web/assets/manifest.json`. A missing model shows as a box.
Pipeline in `web/pipeline/` (copied from game-kitchen), keys in `web/.env`:

```bash
cd web
npm run concept -- <id>    # picture from pipeline/prompts/<id>.yaml (Seedream, costs money)
npm run tripo -- <id>      # 3D model from the picture (Tripo, ~60 credits, max 10 per run)
npm run optimize -- <id>   # cut to ~10000 tris, 1024px textures, add to manifest
npm run dev                # then open /preview.html to see all models
                           # or /compare.html?id=<id>: concept art next to the raw and game model
```
Every paid call is logged in `web/pipeline/costs.csv`.
