package game

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
)

// Save format. Kept apart from the view types, so hidden state stays out of what players see.
type savedPlayer struct {
	No       int
	Name     string
	Secret   string
	Money    float64
	Hand     []*Card
	CanBuild bool
	Choices  []*Card
	Bid      *int
	Cost     float64
}

type savedField struct {
	Field
	BuildState int
	BaseLevel  int
}

type savedGame struct {
	ID                     string
	Players                []savedPlayer
	State                  State
	Year, Month, TurnsLeft int
	Fields                 []savedField
	MinX, MinY, MaxX, MaxY int
	FreeRange              [][2]int
	Commercial, Misc       []*Card
	Auction                []*Card
	OnTurn                 []int
	PickQueue              [][]int
	LastBids               []BidInfo
	Income                 []Income
	NextCardID             int
	RNG                    []byte
}

// UnmarshalJSON restores a card from its id and number; the rest comes from the card table.
func (c *Card) UnmarshalJSON(b []byte) error {
	var v struct{ ID, No int }
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	d := defs[v.No]
	if d == nil {
		return fmt.Errorf("unknown card no %d", v.No)
	}
	c.ID, c.CardDef = v.ID, d
	return nil
}

func (g *Game) MarshalJSON() ([]byte, error) {
	rng, err := g.src.MarshalBinary()
	if err != nil {
		return nil, err
	}
	s := savedGame{ID: g.ID, State: g.State, Year: g.Year, Month: g.Month, TurnsLeft: g.TurnsLeft,
		MinX: g.minX, MinY: g.minY, MaxX: g.maxX, MaxY: g.maxY, FreeRange: g.freeRange,
		Commercial: g.commercial, Misc: g.misc, Auction: g.auction, PickQueue: g.pickQueue,
		LastBids: g.lastBids, Income: g.income, NextCardID: g.nextCardID, RNG: rng}
	for _, p := range g.Players {
		s.Players = append(s.Players, savedPlayer{p.No, p.Name, p.Secret, p.Money, p.Hand, p.CanBuild, p.choices, p.bid, p.cost})
	}
	for _, f := range g.sortedFields() {
		s.Fields = append(s.Fields, savedField{*f, f.buildState, f.baseLevel})
	}
	for no := range g.onTurn {
		s.OnTurn = append(s.OnTurn, no)
	}
	return json.Marshal(s)
}

// Load rebuilds a saved game. All players start offline.
func Load(b []byte) (*Game, error) {
	var s savedGame
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	g := &Game{ID: s.ID, State: s.State, Year: s.Year, Month: s.Month, TurnsLeft: s.TurnsLeft,
		minX: s.MinX, minY: s.MinY, maxX: s.MaxX, maxY: s.MaxY, freeRange: s.FreeRange,
		commercial: s.Commercial, misc: s.Misc, auction: s.Auction, pickQueue: s.PickQueue,
		lastBids: s.LastBids, income: s.Income, nextCardID: s.NextCardID,
		fields: map[[2]int]*Field{}, onTurn: map[int]bool{}, src: &rand.PCG{}}
	if err := g.src.UnmarshalBinary(s.RNG); err != nil {
		return nil, err
	}
	g.rng = rand.New(g.src)
	for i, p := range s.Players {
		if p.No != i {
			return nil, fmt.Errorf("player %d has no %d", i, p.No)
		}
		g.Players = append(g.Players, &Player{No: p.No, Name: p.Name, Secret: p.Secret, Money: p.Money,
			Hand: p.Hand, CanBuild: p.CanBuild, choices: p.Choices, bid: p.Bid, cost: p.Cost})
	}
	for _, sf := range s.Fields {
		f := sf.Field
		f.buildState, f.baseLevel, f.supply = sf.BuildState, sf.BaseLevel, map[int]int{}
		g.fields[[2]int{f.X, f.Y}] = &f
	}
	for _, no := range s.OnTurn {
		if no < 0 || no >= len(g.Players) {
			return nil, fmt.Errorf("bad player no %d on turn", no)
		}
		g.onTurn[no] = true
	}
	return g, nil
}
