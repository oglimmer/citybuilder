package game

import (
	"encoding/json"
	"testing"
)

func newGame(t *testing.T, names ...string) (*Game, []*Player) {
	t.Helper()
	g := New("g", 1)
	var ps []*Player
	for _, n := range names {
		p, err := g.Join(n, n)
		if err != nil {
			t.Fatal(err)
		}
		p.Online = 1
		ps = append(ps, p)
	}
	return g, ps
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestBoard(t *testing.T) {
	g := New("g", 1)
	if len(g.fields) != 72 || len(g.freeRange) != 16 {
		t.Fatalf("fields=%d free=%d", len(g.fields), len(g.freeRange))
	}
	for range 17 { // forces the ring to grow once
		g.addBlock(6, 0)
	}
	if len(g.fields) != 72+17*8 {
		t.Fatalf("fields=%d", len(g.fields))
	}
	if _, ok := g.fields[[2]int{-2, -2}]; ok {
		t.Fatal("block center must stay empty")
	}
}

func TestFullGame(t *testing.T) {
	g, ps := newGame(t, "a", "b")
	a, b := ps[0], ps[1]
	if g.Start(b, 2) == nil {
		t.Fatal("non-host must not start")
	}
	must(t, g.Start(a, 2))
	for _, p := range ps {
		must(t, g.PickInitial(p, p.choices[0].ID))
	}
	if g.State != CityView || len(a.Hand) != 1 {
		t.Fatalf("state=%d hand=%d", g.State, len(a.Hand))
	}

	// a builds its shop; b must not see it this turn
	h := g.View(a).Hand[0]
	tg := h.Targets[0]
	must(t, g.Play(a, h.ID, tg[0], tg[1]))
	if g.Play(a, 999, 0, 0) == nil {
		t.Fatal("unknown card must fail")
	}
	for _, f := range g.View(b).Fields {
		if f.X == tg[0] && f.Y == tg[1] && f.Type != Unknown {
			t.Fatal("new shop must be hidden from b")
		}
	}

	must(t, g.EndRound(a))
	must(t, g.EndRound(b))
	if g.State != Bidding || len(g.auction) != 3 || len(g.fields) != 80 || g.Month != 9 {
		t.Fatalf("state=%d auction=%d fields=%d month=%d", g.State, len(g.auction), len(g.fields), g.Month)
	}
	moneyA := a.Money
	must(t, g.Bid(a, 10))
	must(t, g.Bid(b, 5))
	if g.State != PickCard || !g.onTurn[a.No] || g.onTurn[b.No] {
		t.Fatal("a must pick first")
	}
	if a.cost != 10 || b.cost != 0 {
		t.Fatalf("cost a=%v b=%v", a.cost, b.cost)
	}
	if want := moneyA - 10; want < 0 && a.Money != want*1.03 || want >= 0 && a.Money != want {
		t.Fatalf("money a=%v", a.Money)
	}
	must(t, g.Pick(a, &g.auction[0].ID))
	must(t, g.Pick(b, nil))
	if g.State != CityView || len(a.Hand) != 1 {
		t.Fatalf("state=%d", g.State)
	}
	must(t, g.EndRound(a))
	must(t, g.EndRound(b))
	if g.State != GameOver {
		t.Fatalf("state=%d", g.State)
	}
}

func TestBidParts(t *testing.T) {
	g, ps := newGame(t, "a", "b", "c", "d")
	g.State = Bidding
	g.initTurn()
	must(t, g.Bid(ps[0], 30))
	must(t, g.Bid(ps[1], 20))
	must(t, g.Bid(ps[2], 20))
	ps[3].Online = 0 // offline, no bid
	g.Advance()
	if ps[0].cost != 30 || ps[1].cost != 0 || ps[2].cost != 0 {
		t.Fatalf("costs %v %v %v", ps[0].cost, ps[1].cost, ps[2].cost)
	}
	if len(g.pickQueue) != 2 { // group {b,c} and offline {d} wait behind a
		t.Fatalf("queue=%v", g.pickQueue)
	}
	if d := ps[0].Money + 30.9; d > 1e-9 || d < -1e-9 {
		t.Fatalf("interest money=%v", ps[0].Money)
	}
}

func TestOfflinePlayerDoesNotBlock(t *testing.T) {
	g, ps := newGame(t, "a", "b")
	must(t, g.Start(ps[0], 5))
	ps[1].Online = 0
	g.Advance()
	must(t, g.PickInitial(ps[0], ps[0].choices[0].ID))
	if g.State != CityView {
		t.Fatalf("state=%d", g.State)
	}
}

func TestRentAndSupply(t *testing.T) {
	g, ps := newGame(t, "a")
	a := ps[0]
	g.Players[0].Money = 0
	// Aldi (range 1, profit 10 for all houses) at 0:0; neighbors 1:0, 0:1, 1:1 are not centers... 1:1 is a center.
	f := g.fields[[2]int{0, 0}]
	c := g.newCard(101)
	f.Type, f.Owner, f.OwnerName, f.Card = Groceries, 0, "a", c
	want := 0.0
	for _, k := range [][2]int{{1, 0}, {0, 1}} {
		n := g.fields[k]
		n.HouseType, n.Pop = 6, 4 // bungalow stays bungalow at level 0
		want += 10 * 4
	}
	g.calcCity()
	if a.Money != want {
		t.Fatalf("rent=%v want %v", a.Money, want)
	}
}

// A saved and loaded game must look the same and play on the same way (random state included).
func TestSaveLoad(t *testing.T) {
	g, ps := newGame(t, "a", "b")
	must(t, g.Start(ps[0], 3))
	for _, p := range ps {
		must(t, g.PickInitial(p, p.choices[0].ID))
	}
	h := g.View(ps[0]).Hand[0]
	must(t, g.Play(ps[0], h.ID, h.Targets[0][0], h.Targets[0][1]))

	b, err := json.Marshal(g)
	must(t, err)
	g2, err := Load(b)
	must(t, err)
	for _, p := range g2.Players {
		p.Online = 1
	}
	step := func(g *Game) string {
		must(t, g.EndRound(g.Players[0]))
		must(t, g.EndRound(g.Players[1]))
		must(t, g.Bid(g.Players[0], 7))
		must(t, g.Bid(g.Players[1], 3))
		v, _ := json.Marshal([]View{g.View(g.Players[0]), g.View(g.Players[1])})
		return string(v)
	}
	if a, b := step(g), step(g2); a != b {
		t.Fatalf("loaded game differs:\n%s\n%s", a, b)
	}
}
