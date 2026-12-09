// CityBuilder server: JSON actions over POST, per-player game state pushed over Server-Sent Events.
package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"citybuilder/game"
)

// shortcut: one lock for all games, and every change rewrites the game's file. Fine for a few games at once.
var (
	dataDir string
	mu      sync.Mutex
	games   = map[string]*game.Game{}
	players = map[string]seat{} // secret -> seat
	subs    = map[*game.Game]map[chan struct{}]bool{}
)

type seat struct {
	g *game.Game
	p *game.Player
}

func token() string {
	b := make([]byte, 12)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// save writes the game to dataDir/<id>.json. Finished games are removed. Call with mu held.
func save(g *game.Game) {
	path := filepath.Join(dataDir, g.ID+".json")
	if g.State == game.GameOver {
		os.Remove(path)
		return
	}
	b, err := json.Marshal(g)
	if err == nil {
		tmp := path + ".tmp"
		if err = os.WriteFile(tmp, b, 0o600); err == nil {
			err = os.Rename(tmp, path) // no half-written file on a crash
		}
	}
	if err != nil {
		log.Printf("save %s: %v", g.ID, err)
	}
}

func loadAll() error {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	paths, err := filepath.Glob(filepath.Join(dataDir, "*.json"))
	if err != nil {
		return err
	}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		g, err := game.Load(b)
		if err != nil {
			log.Printf("skip %s: %v", path, err) // keep the file for a look, start without it
			continue
		}
		addGame(g)
		for _, p := range g.Players {
			players[p.Secret] = seat{g, p}
		}
	}
	log.Printf("loaded %d games from %s", len(games), dataDir)
	return nil
}

func addGame(g *game.Game) {
	games[g.ID] = g
	subs[g] = map[chan struct{}]bool{}
}

func broadcast(g *game.Game) {
	for ch := range subs[g] {
		select {
		case ch <- struct{}{}:
		default: // an update is already pending
		}
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, err error) {
	writeJSON(w, code, map[string]string{"error": err.Error()})
}

func readName(r *http.Request) (string, error) {
	var req struct{ Name string }
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<12)).Decode(&req); err != nil {
		return "", err
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 30 {
		return "", errors.New("name must be 1-30 characters")
	}
	return name, nil
}

func join(w http.ResponseWriter, g *game.Game, name string) {
	secret := token()
	p, err := g.Join(name, secret)
	if err != nil {
		fail(w, http.StatusConflict, err)
		return
	}
	players[secret] = seat{g, p}
	save(g)
	broadcast(g)
	writeJSON(w, http.StatusOK, map[string]string{"gameId": g.ID, "player": secret})
}

func createGame(w http.ResponseWriter, r *http.Request) {
	name, err := readName(r)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	g := game.New(token()[:8], uint64(time.Now().UnixNano()))
	addGame(g)
	join(w, g, name)
}

func joinGame(w http.ResponseWriter, r *http.Request) {
	name, err := readName(r)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	g := games[r.PathValue("id")]
	if g == nil {
		fail(w, http.StatusNotFound, errors.New("no such game"))
		return
	}
	join(w, g, name)
}

// listGames shows games that wait for players and have someone online.
func listGames(w http.ResponseWriter, r *http.Request) {
	type entry struct {
		ID      string   `json:"id"`
		Players []string `json:"players"`
	}
	mu.Lock()
	defer mu.Unlock()
	list := []entry{}
	for _, g := range games {
		if g.State != game.Waiting {
			continue
		}
		e := entry{ID: g.ID}
		online := false
		for _, p := range g.Players {
			e.Players = append(e.Players, p.Name)
			online = online || p.Online > 0
		}
		if online {
			list = append(list, e)
		}
	}
	writeJSON(w, http.StatusOK, list)
}

func events(w http.ResponseWriter, r *http.Request) {
	mu.Lock()
	s, ok := players[r.URL.Query().Get("player")]
	if !ok {
		mu.Unlock()
		fail(w, http.StatusNotFound, errors.New("unknown player"))
		return
	}
	ch := make(chan struct{}, 1)
	subs[s.g][ch] = true
	s.p.Online++
	s.g.Advance() // offline players may have been the only ones left to wait for
	save(s.g)
	broadcast(s.g)
	mu.Unlock()

	defer func() {
		mu.Lock()
		delete(subs[s.g], ch)
		s.p.Online--
		s.g.Advance() // an offline player must not block the others
		save(s.g)
		broadcast(s.g)
		mu.Unlock()
	}()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	rc := http.NewResponseController(w)
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			fmt.Fprint(w, ": ping\n\n")
		case <-ch:
			mu.Lock()
			b, err := json.Marshal(s.g.View(s.p))
			mu.Unlock()
			if err != nil {
				log.Print(err)
				return
			}
			fmt.Fprintf(w, "data: %s\n\n", b)
		}
		if rc.Flush() != nil {
			return
		}
	}
}

type action struct {
	Player string `json:"player"`
	Type   string `json:"type"`
	CardID *int   `json:"cardId"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Amount int    `json:"amount"`
	Turns  int    `json:"turns"`
}

func act(w http.ResponseWriter, r *http.Request) {
	var a action
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<12)).Decode(&a); err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	s, ok := players[a.Player]
	if !ok {
		fail(w, http.StatusNotFound, errors.New("unknown player"))
		return
	}
	g, p := s.g, s.p
	needCard := func(f func(int) error) error {
		if a.CardID == nil {
			return errors.New("cardId missing")
		}
		return f(*a.CardID)
	}
	var err error
	switch a.Type {
	case "start":
		err = g.Start(p, a.Turns)
	case "pickInitial":
		err = needCard(func(id int) error { return g.PickInitial(p, id) })
	case "play":
		err = needCard(func(id int) error { return g.Play(p, id, a.X, a.Y) })
	case "discard":
		err = needCard(func(id int) error { return g.Discard(p, id) })
	case "endRound":
		err = g.EndRound(p)
	case "bid":
		err = g.Bid(p, a.Amount)
	case "pick":
		err = g.Pick(p, a.CardID)
	default:
		err = errors.New("unknown action")
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	save(g)
	broadcast(g)
	w.WriteHeader(http.StatusNoContent)
}

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	web := flag.String("web", "../web/dist", "built web client folder")
	flag.StringVar(&dataDir, "data", "data", "folder for saved games")
	flag.Parse()
	if err := loadAll(); err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/games", listGames)
	mux.HandleFunc("POST /api/games", createGame)
	mux.HandleFunc("POST /api/games/{id}/join", joinGame)
	mux.HandleFunc("GET /api/events", events)
	mux.HandleFunc("POST /api/action", act)
	mux.Handle("/", http.FileServer(http.Dir(*web)))
	log.Printf("listening on %s", *addr)
	log.Fatal(http.ListenAndServe(*addr, mux))
}
