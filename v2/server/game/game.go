// Package game holds the CityBuilder rules. It is not safe for concurrent use: the caller locks.
package game

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"sort"
)

type State int

const (
	Waiting State = iota
	CityView
	Bidding
	PickCard
	PickInitial
	GameOver
)

var stateNames = []string{"waiting", "city", "bidding", "pick", "pickInitial", "over"}

const MaxPlayers = 8

type Field struct {
	X          int       `json:"x"`
	Y          int       `json:"y"`
	Type       FieldType `json:"type"`
	Owner      int       `json:"owner"` // player no, -1 = nobody
	OwnerName  string    `json:"ownerName,omitempty"`
	Card       *Card     `json:"card,omitempty"`
	HouseType  int       `json:"houseType,omitempty"`
	Pop        int       `json:"pop,omitempty"`
	LocalLevel int       `json:"localLevel"`
	buildState int       // 1 = built this turn, hidden from others
	baseLevel  int
	supply     map[int]int
}

type Player struct {
	No       int
	Name     string
	Secret   string
	Money    float64
	Hand     []*Card
	CanBuild bool
	Online   int // open connections
	choices  []*Card
	bid      *int
	cost     float64
}

type BidInfo struct {
	Name string  `json:"name"`
	Bid  int     `json:"bid"`
	Cost float64 `json:"cost"`
}

type Income struct {
	Name   string  `json:"name"`
	Amount float64 `json:"amount"`
	Title  string  `json:"title"`
	X      int     `json:"x"`
	Y      int     `json:"y"`
}

type Game struct {
	ID         string
	Players    []*Player
	State      State
	Year       int
	Month      int
	TurnsLeft  int
	fields     map[[2]int]*Field
	minX, minY int
	maxX, maxY int
	freeRange  [][2]int
	commercial []*Card
	misc       []*Card
	auction    []*Card
	onTurn     map[int]bool // player nos the game waits for
	pickQueue  [][]int
	lastBids   []BidInfo
	income     []Income
	nextCardID int
	rng        *rand.Rand
	src        *rand.PCG // kept so the random state can be saved
}

func New(id string, seed uint64) *Game {
	g := &Game{ID: id, Year: 2012, Month: 8, fields: map[[2]int]*Field{}, maxX: 8, maxY: 8,
		onTurn: map[int]bool{}, src: rand.NewPCG(seed, seed^0x9e3779b97f4a7c15)}
	g.rng = rand.New(g.src)
	for x := 0; x <= 8; x++ {
		for y := 0; y <= 8; y++ {
			if !isCenter(x, y) {
				g.addField(x, y, 6, 0)
			}
		}
	}
	g.makeFreeRange()
	return g
}

func mod3(v int) int         { return ((v % 3) + 3) % 3 }
func isCenter(x, y int) bool { return mod3(x) == 1 && mod3(y) == 1 } // block centers stay empty

func (g *Game) addField(x, y, houseType, level int) {
	g.fields[[2]int{x, y}] = &Field{X: x, Y: y, Type: House, Owner: -1, HouseType: houseType,
		Pop: g.rng.IntN(maxPop[houseType]) + 1, LocalLevel: level, baseLevel: level, supply: map[int]int{}}
}

// makeFreeRange lists the 3x3 block slots in a ring around the current bounds.
func (g *Game) makeFreeRange() {
	for x := g.minX - 3; x <= g.maxX+3; x += 3 {
		g.freeRange = append(g.freeRange, [2]int{x, g.minY - 3}, [2]int{x, g.maxY + 1})
	}
	for y := g.minY; y <= g.maxY; y += 3 {
		g.freeRange = append(g.freeRange, [2]int{g.minX - 3, y}, [2]int{g.maxX + 1, y})
	}
}

func (g *Game) addBlock(houseType, level int) {
	if len(g.freeRange) == 0 {
		g.minX, g.minY, g.maxX, g.maxY = g.minX-3, g.minY-3, g.maxX+3, g.maxY+3
		g.makeFreeRange()
	}
	i := g.rng.IntN(len(g.freeRange))
	b := g.freeRange[i]
	g.freeRange = slices.Delete(g.freeRange, i, i+1)
	for x := b[0]; x < b[0]+3; x++ {
		for y := b[1]; y < b[1]+3; y++ {
			if !isCenter(x, y) {
				g.addField(x, y, houseType, level)
			}
		}
	}
}

func (g *Game) sortedFields() []*Field {
	out := make([]*Field, 0, len(g.fields))
	for _, f := range g.fields {
		out = append(out, f)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Y != out[j].Y {
			return out[i].Y < out[j].Y
		}
		return out[i].X < out[j].X
	})
	return out
}

func (g *Game) neighbors(f *Field, r int, fn func(*Field)) {
	for dx := -r; dx <= r; dx++ {
		for dy := -r; dy <= r; dy++ {
			if n := g.fields[[2]int{f.X + dx, f.Y + dy}]; n != nil && (dx != 0 || dy != 0) {
				fn(n)
			}
		}
	}
}

// ---- decks ----

func (g *Game) newCard(no int) *Card {
	g.nextCardID++
	return &Card{ID: g.nextCardID, CardDef: defs[no]}
}

func (g *Game) buildCommercial(blocks int) []*Card {
	var cs []*Card
	for range blocks {
		for _, no := range commercialDeck {
			cs = append(cs, g.newCard(no))
		}
	}
	g.rng.Shuffle(len(cs), func(i, j int) { cs[i], cs[j] = cs[j], cs[i] })
	return cs
}

func (g *Game) buildMisc(blocks int) []*Card {
	var cs []*Card
	for range blocks {
		for _, e := range miscDeck {
			for range e[1] {
				cs = append(cs, g.newCard(e[0]))
			}
		}
	}
	g.rng.Shuffle(len(cs), func(i, j int) { cs[i], cs[j] = cs[j], cs[i] })
	return cs
}

func pop(stack *[]*Card, refill func() []*Card) *Card {
	if len(*stack) == 0 {
		*stack = refill()
	}
	c := (*stack)[len(*stack)-1]
	*stack = (*stack)[:len(*stack)-1]
	return c
}

func takeCard(cards *[]*Card, id int) *Card {
	for i, c := range *cards {
		if c.ID == id {
			*cards = slices.Delete(*cards, i, i+1)
			return c
		}
	}
	return nil
}

// ---- turn bookkeeping ----

func (g *Game) initTurn() {
	g.onTurn = map[int]bool{}
	for _, p := range g.Players {
		g.onTurn[p.No] = true
	}
}

func (g *Game) done(p *Player) {
	delete(g.onTurn, p.No)
	g.Advance()
}

func (g *Game) anyOnline() bool {
	return slices.ContainsFunc(g.Players, func(p *Player) bool { return p.Online > 0 })
}

// allDone ignores offline players so they never block the game.
func (g *Game) allDone() bool {
	for no := range g.onTurn {
		if g.Players[no].Online > 0 {
			return false
		}
	}
	return true
}

// Advance moves the game on while nobody online has anything left to do.
// Call it after a player goes offline.
func (g *Game) Advance() {
	for g.anyOnline() && g.allDone() {
		switch g.State {
		case PickInitial:
			g.State = CityView
			g.initTurn()
		case CityView:
			g.endTurn()
		case Bidding:
			g.resolveBids()
		case PickCard:
			g.nextPickGroup()
		default:
			return
		}
	}
}

func (g *Game) endTurn() {
	ht := g.rng.IntN(3)*3 + 3 // two-family house, bungalow or charity building
	g.addBlock(ht, map[int]int{3: 30, 6: 0, 9: -10}[ht])
	g.calcCity()
	g.Month++
	if g.Month > 12 {
		g.Month, g.Year = 1, g.Year+1
	}
	g.TurnsLeft--
	if g.TurnsLeft <= 0 {
		g.State = GameOver
		g.onTurn = map[int]bool{}
		return
	}
	g.State = Bidding
	g.auction = nil
	for range g.Players {
		g.auction = append(g.auction, pop(&g.commercial, func() []*Card { return g.buildCommercial(5) }))
	}
	g.auction = append(g.auction, pop(&g.misc, func() []*Card { return g.buildMisc(5) }))
	for _, p := range g.Players {
		p.bid, p.cost, p.CanBuild = nil, 0, true
	}
	g.initTurn()
}

// calcCity runs the monthly city simulation and pays rent to shop owners.
func (g *Game) calcCity() {
	fields := g.sortedFields()
	var shops []*Field
	for _, f := range fields {
		if f.buildState == 1 {
			f.buildState = 2
		}
		if f.Type == House {
			clear(f.supply)
			f.LocalLevel = f.baseLevel
		} else if f.Card != nil {
			shops = append(shops, f)
		}
	}
	for _, s := range shops {
		g.neighbors(s, s.Card.Range, func(n *Field) {
			if n.Type == House {
				n.LocalLevel += s.Card.LocalLevelMod
			}
		})
	}
	for _, f := range fields {
		if f.Type == House {
			g.socialChange(f)
		}
	}
	for _, s := range shops {
		g.neighbors(s, s.Card.Range, func(n *Field) {
			if n.Type == House && s.Card.profit(n.HouseType) > 0 {
				n.supply[s.Card.supplyKey()]++
			}
		})
	}
	g.income = nil
	for _, s := range shops {
		rent := 0.0
		g.neighbors(s, s.Card.Range, func(n *Field) {
			if sup := n.supply[s.Card.supplyKey()]; n.Type == House && sup > 0 {
				rent += float64(s.Card.profit(n.HouseType)*n.Pop) / float64(sup)
			}
		})
		g.Players[s.Owner].Money += rent
		g.income = append(g.income, Income{s.OwnerName, rent, s.Card.Title, s.X, s.Y})
	}
}

func classOfLevel(level int) class {
	for _, c := range classes {
		if level >= c.min && level <= c.max {
			return c
		}
	}
	return classes[len(classes)-1]
}

func (g *Game) rebuild(f *Field, c class) {
	f.HouseType = c.houses[g.rng.IntN(len(c.houses))]
	f.Pop = g.rng.IntN(maxPop[f.HouseType]) + 1
}

// socialChange makes a house fit the class of its local level.
func (g *Game) socialChange(f *Field) {
	if c := classOfLevel(f.LocalLevel); !slices.Contains(c.houses, f.HouseType) {
		g.rebuild(f, c)
	}
}

func (g *Game) gentrify(f *Field) {
	if f.Type != House || f.LocalLevel < 0 {
		return
	}
	if c := classOfLevel(f.LocalLevel); f.HouseType > c.houses[len(c.houses)-1] {
		g.rebuild(f, c)
	}
}

func (g *Game) populate(f *Field) {
	if room := maxPop[f.HouseType] - f.Pop; f.Type == House && room > 0 {
		f.Pop += g.rng.IntN(room) + 1
	}
}

func (g *Game) relocate(f *Field) {
	if f.Type != House {
		return
	}
	for _, c := range classes {
		if slices.Contains(c.houses, f.HouseType) {
			ht := c.houses[g.rng.IntN(len(c.houses))]
			pop := g.rng.IntN(maxPop[ht]) + 1
			if (ht < f.HouseType && ht != 6) || pop > f.Pop {
				f.HouseType, f.Pop = ht, pop
			}
			return
		}
	}
}

// resolveBids charges bids and builds the pick order: highest bid picks first.
// Group i of n pays bid*(n-1-i)/(n-1); the top group pays full, the last group pays nothing.
func (g *Game) resolveBids() {
	var bidders []*Player
	var rest []int
	for _, p := range g.Players {
		if p.bid == nil && p.Online > 0 {
			zero := 0
			p.bid = &zero
		}
		if p.bid != nil {
			bidders = append(bidders, p)
		} else {
			rest = append(rest, p.No)
		}
	}
	sort.SliceStable(bidders, func(i, j int) bool { return *bidders[i].bid > *bidders[j].bid })
	var groups [][]*Player
	for i, p := range bidders {
		if i == 0 || *p.bid != *bidders[i-1].bid {
			groups = append(groups, nil)
		}
		groups[len(groups)-1] = append(groups[len(groups)-1], p)
	}
	g.pickQueue = nil
	g.lastBids = nil
	last := len(groups) - 1
	for i, grp := range groups {
		part := 1.0
		if i > 0 {
			part = float64(last-i) / float64(last)
		}
		var nos []int
		for _, p := range grp {
			p.cost = float64(*p.bid) * part
			p.Money -= p.cost
			nos = append(nos, p.No)
		}
		g.pickQueue = append(g.pickQueue, nos)
	}
	for _, p := range g.Players {
		if p.Money < 0 {
			p.Money *= 1.03 // 3% interest on debt
		}
		b := BidInfo{Name: p.Name, Cost: p.cost}
		if p.bid != nil {
			b.Bid = *p.bid
		}
		g.lastBids = append(g.lastBids, b)
	}
	if len(rest) > 0 {
		g.pickQueue = append(g.pickQueue, rest)
	}
	g.State = PickCard
	g.onTurn = map[int]bool{}
}

func (g *Game) nextPickGroup() {
	for len(g.pickQueue) > 0 {
		grp := g.pickQueue[0]
		g.pickQueue = g.pickQueue[1:]
		if slices.ContainsFunc(grp, func(no int) bool { return g.Players[no].Online > 0 }) {
			g.onTurn = map[int]bool{}
			for _, no := range grp {
				g.onTurn[no] = true
			}
			return
		}
	}
	g.State = CityView
	g.auction = nil
	g.initTurn()
}

// ---- player actions ----

var (
	ErrNotYourTurn = errors.New("not your turn")
	ErrNoCard      = errors.New("card not available")
	ErrBadTarget   = errors.New("invalid target")
)

func (g *Game) Join(name, secret string) (*Player, error) {
	if g.State != Waiting {
		return nil, errors.New("game already started")
	}
	if len(g.Players) >= MaxPlayers {
		return nil, errors.New("game is full")
	}
	p := &Player{No: len(g.Players), Name: name, Secret: secret}
	g.Players = append(g.Players, p)
	return p, nil
}

func (g *Game) Start(p *Player, turns int) error {
	if g.State != Waiting || p.No != 0 {
		return errors.New("only the host can start a waiting game")
	}
	if turns < 1 || turns > 120 {
		return errors.New("turns must be 1-120")
	}
	g.TurnsLeft = turns
	g.State = PickInitial
	deck := g.buildCommercial(1)
	for _, pl := range g.Players {
		if len(deck) < 4 {
			deck = g.buildCommercial(1)
		}
		pl.choices = slices.Clone(deck[len(deck)-4:])
		deck = deck[:len(deck)-4]
		pl.CanBuild = true
	}
	g.commercial = g.buildCommercial(5)
	g.misc = g.buildMisc(5)
	g.initTurn()
	g.Advance()
	return nil
}

func (g *Game) PickInitial(p *Player, cardID int) error {
	if g.State != PickInitial || !g.onTurn[p.No] {
		return ErrNotYourTurn
	}
	c := takeCard(&p.choices, cardID)
	if c == nil {
		return ErrNoCard
	}
	p.Hand = append(p.Hand, c)
	p.choices = nil
	g.done(p)
	return nil
}

func visible(f *Field, p *Player) bool { return f.buildState != 1 || f.Owner == p.No }

func (g *Game) canTarget(p *Player, c *Card, f *Field) bool {
	if !visible(f, p) {
		return false
	}
	switch c.Kind {
	case KindShop:
		return f.Type == House && (c.MinHouse == 0 || (f.HouseType >= c.MinHouse && f.HouseType <= c.MaxHouse))
	case KindGentrify, KindPopulation, KindRelocate:
		return f.Type == House
	case KindRemove:
		return f.Type == c.Type
	}
	return false
}

// Play plays a hand card. Grow cards ignore x and y.
func (g *Game) Play(p *Player, cardID, x, y int) error {
	if g.State != CityView || !g.onTurn[p.No] {
		return ErrNotYourTurn
	}
	i := slices.IndexFunc(p.Hand, func(c *Card) bool { return c.ID == cardID })
	if i < 0 {
		return ErrNoCard
	}
	c := p.Hand[i]
	if c.Kind == KindGrow {
		g.addBlock(c.growHouse, c.growLevel)
		p.Hand = slices.Delete(p.Hand, i, i+1)
		return nil
	}
	if !p.CanBuild {
		return errors.New("you already built this turn")
	}
	f := g.fields[[2]int{x, y}]
	if f == nil || !g.canTarget(p, c, f) {
		return ErrBadTarget
	}
	switch c.Kind {
	case KindShop:
		f.Type, f.Owner, f.OwnerName, f.Card, f.HouseType, f.Pop, f.buildState = c.Type, p.No, p.Name, c, 0, 0, 1
		p.CanBuild = false
	case KindRemove:
		f.Type, f.Owner, f.OwnerName, f.Card, f.HouseType, f.buildState = House, -1, "", nil, 6, 1
		f.Pop = g.rng.IntN(maxPop[6]) + 1
		p.CanBuild = false
	default:
		act := map[Kind]func(*Field){KindGentrify: g.gentrify, KindPopulation: g.populate, KindRelocate: g.relocate}[c.Kind]
		act(f)
		g.neighbors(f, c.Range, act)
	}
	p.Hand = slices.Delete(p.Hand, i, i+1)
	return nil
}

func (g *Game) Discard(p *Player, cardID int) error {
	if takeCard(&p.Hand, cardID) == nil {
		return ErrNoCard
	}
	return nil
}

func (g *Game) EndRound(p *Player) error {
	if g.State != CityView || !g.onTurn[p.No] {
		return ErrNotYourTurn
	}
	g.done(p)
	return nil
}

func (g *Game) Bid(p *Player, amount int) error {
	if g.State != Bidding || !g.onTurn[p.No] {
		return ErrNotYourTurn
	}
	if amount < 0 || amount > 1_000_000_000 {
		return errors.New("bid must be 0 or more")
	}
	p.bid = &amount
	g.done(p)
	return nil
}

// Pick takes an auction card, or passes when cardID is nil.
func (g *Game) Pick(p *Player, cardID *int) error {
	if g.State != PickCard || !g.onTurn[p.No] {
		return ErrNotYourTurn
	}
	if cardID != nil {
		c := takeCard(&g.auction, *cardID)
		if c == nil {
			return ErrNoCard
		}
		p.Hand = append(p.Hand, c)
	}
	g.done(p)
	return nil
}

// ---- per-player view ----

type PlayerView struct {
	No      int     `json:"no"`
	Name    string  `json:"name"`
	Money   float64 `json:"money"`
	Online  bool    `json:"online"`
	Waiting bool    `json:"waiting"` // the game waits for this player
}

type HandCard struct {
	*Card
	Targets [][2]int `json:"targets"`
}

type View struct {
	GameID    string       `json:"gameId"`
	State     string       `json:"state"`
	Date      string       `json:"date"`
	TurnsLeft int          `json:"turnsLeft"`
	You       int          `json:"you"`
	YourTurn  bool         `json:"yourTurn"`
	CanBuild  bool         `json:"canBuild"`
	Players   []PlayerView `json:"players"`
	Fields    []*Field     `json:"fields"`
	Hand      []HandCard   `json:"hand"`
	Choices   []*Card      `json:"choices"` // initial picks or auction cards
	LastBids  []BidInfo    `json:"lastBids"`
	Income    []Income     `json:"income"`
}

var months = []string{"January", "February", "March", "April", "May", "June", "July",
	"August", "September", "October", "November", "December"}

func (g *Game) View(p *Player) View {
	v := View{GameID: g.ID, State: stateNames[g.State], Date: fmt.Sprintf("%s %d", months[g.Month-1], g.Year),
		TurnsLeft: g.TurnsLeft, You: p.No, YourTurn: g.onTurn[p.No], CanBuild: p.CanBuild,
		LastBids: g.lastBids, Income: g.income, Hand: []HandCard{}, Choices: g.auction}
	if g.State == PickInitial {
		v.Choices = p.choices
	}
	for _, pl := range g.Players {
		v.Players = append(v.Players, PlayerView{pl.No, pl.Name, pl.Money, pl.Online > 0, g.onTurn[pl.No]})
	}
	for _, f := range g.sortedFields() {
		if visible(f, p) {
			v.Fields = append(v.Fields, f)
		} else {
			v.Fields = append(v.Fields, &Field{X: f.X, Y: f.Y, Type: Unknown, Owner: -1})
		}
	}
	for _, c := range p.Hand {
		h := HandCard{Card: c, Targets: [][2]int{}}
		for _, f := range g.sortedFields() {
			if c.Kind != KindGrow && g.canTarget(p, c, f) {
				h.Targets = append(h.Targets, [2]int{f.X, f.Y})
			}
		}
		v.Hand = append(v.Hand, h)
	}
	return v
}
