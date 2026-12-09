package game

import "fmt"

type FieldType int

const (
	Unknown    FieldType = -1 // hidden from this player (built this turn by someone else)
	House      FieldType = 0
	Food       FieldType = 1
	Groceries  FieldType = 2
	Clothing   FieldType = 3
	Jewelry    FieldType = 4
	Electronic FieldType = 5
	Public     FieldType = 6 // police, hospital, fire station
	Criminal   FieldType = 7
)

// House types 1 (villa, rich) .. 10 (ghetto tower, poor).
var maxPop = [11]int{0, 4, 8, 8, 16, 32, 4, 60, 240, 60, 240}

// Social classes by local level, each with the house types it builds.
type class struct {
	min, max int
	houses   []int
}

var classes = []class{
	{-99999, -1, []int{9, 10}},
	{0, 29, []int{6, 7, 8}},
	{30, 99, []int{3, 4, 5}},
	{100, 249, []int{2}},
	{250, 99999, []int{1}},
}

type Kind string

const (
	KindShop       Kind = "shop"       // replaces a house, earns rent
	KindGentrify   Kind = "gentrify"   // upgrades poor houses to the local class
	KindPopulation Kind = "population" // more people in houses nearby
	KindRelocate   Kind = "relocate"   // new people, maybe new house types
	KindGrow       Kind = "grow"       // city adds a 3x3 block, no target
	KindRemove     Kind = "remove"     // turns a shop of Type back into a house
)

type Profit struct {
	Lo  int `json:"lo"`
	Hi  int `json:"hi"`
	Pro int `json:"pro"`
}

type CardDef struct {
	No            int       `json:"no"`
	Title         string    `json:"title"`
	Text          string    `json:"text"`
	Kind          Kind      `json:"kind"`
	Type          FieldType `json:"fieldType"` // shop: type it becomes; remove: type it removes
	Range         int       `json:"range"`
	Profits       []Profit  `json:"profits,omitempty"`
	LocalLevelMod int       `json:"localLevelMod"`
	MinHouse      int       `json:"minHouse,omitempty"` // shop may only replace these house types; 0 = any
	MaxHouse      int       `json:"maxHouse,omitempty"`
	growHouse     int
	growLevel     int
}

type Card struct {
	ID int `json:"id"`
	*CardDef
}

func (d *CardDef) profit(houseType int) int {
	for _, p := range d.Profits {
		if houseType >= p.Lo && houseType <= p.Hi {
			return p.Pro
		}
	}
	return 0
}

// supplyKey groups shops that compete for the same customers.
func (d *CardDef) supplyKey() int {
	if d.Type == Criminal {
		return 1000 + d.No
	}
	return int(d.Type)
}

func p(lo, hi, pro int) Profit { return Profit{lo, hi, pro} }

func shop(no int, title string, t FieldType, rng, mod int, profits ...Profit) *CardDef {
	return &CardDef{No: no, Title: title, Text: fmt.Sprintf("Build a %q on a residential lot.", title),
		Kind: KindShop, Type: t, Range: rng, Profits: profits, LocalLevelMod: mod}
}

func crime(no int, title string, mod, minH, maxH int, profits ...Profit) *CardDef {
	d := shop(no, title, Criminal, 2, mod, profits...)
	d.Text = fmt.Sprintf("Opens on a residential lot of house type %d-%d.", minH, maxH)
	d.MinHouse, d.MaxHouse = minH, maxH
	return d
}

func remove(no int, title, text string, t FieldType) *CardDef {
	return &CardDef{No: no, Title: title, Text: text, Kind: KindRemove, Type: t}
}

func grow(no, house, level int) *CardDef {
	return &CardDef{No: no, Title: "City Expansion", Text: "The city grows by a 3x3 block.", Kind: KindGrow, growHouse: house, growLevel: level}
}

var defs = map[int]*CardDef{}

func init() {
	all := []*CardDef{
		shop(0, "Italian Bistro", Food, 2, 0, p(5, 10, 20)),
		shop(1, "Italian Restaurant", Food, 2, 0, p(2, 8, 30)),
		shop(2, "Fine Italian Dining", Food, 2, 15, p(1, 1, 500), p(2, 5, 100)),
		shop(3, "Greek Restaurant", Food, 3, 5, p(1, 5, 45), p(6, 8, 15)),
		shop(4, "Chinese Fast Food", Food, 1, 0, p(3, 6, 20), p(7, 10, 10)),
		shop(5, "Mongolian Grill", Food, 2, 0, p(1, 10, 30)),
		shop(6, "Steakhouse", Food, 2, 10, p(1, 5, 200)),
		shop(7, "Haute Cuisine", Food, 2, 30, p(1, 2, 1500)),
		shop(8, "McDonalds", Food, 2, 0, p(6, 8, 7), p(9, 10, 12)),
		shop(9, "Burger King", Food, 2, 0, p(5, 8, 5), p(9, 10, 13)),
		shop(10, "KFC", Food, 3, 0, p(6, 8, 7), p(9, 10, 12)),

		shop(100, "Vegetable Store", Groceries, 3, 0, p(1, 4, 100), p(5, 8, 20), p(9, 10, 2)),
		shop(101, "Aldi", Groceries, 1, 0, p(1, 10, 10)),
		shop(102, "Dollar General", Groceries, 1, 0, p(4, 8, 30), p(9, 10, 5)),
		shop(103, "Trader Joe's", Groceries, 1, 0, p(8, 10, 15)),
		shop(104, "Walmart", Groceries, 3, 0, p(1, 4, 100), p(5, 7, 35), p(8, 10, 10)),
		shop(105, "Whole Foods Market", Groceries, 2, 10, p(1, 2, 300), p(3, 5, 80)),
		shop(106, "Sprouts Farmers Market", Groceries, 2, 0, p(1, 3, 250), p(4, 7, 75)),

		shop(200, "Ross", Clothing, 2, -5, p(9, 10, 1)),
		shop(201, "Target", Clothing, 2, 0, p(5, 7, 30), p(8, 10, 10)),
		shop(202, "Nordstrom", Clothing, 3, 0, p(4, 6, 30), p(7, 8, 10), p(9, 10, 5)),
		shop(203, "H&M", Clothing, 2, 0, p(5, 5, 45), p(6, 8, 10), p(9, 10, 12)),
		shop(204, "Dolce & Gabbana", Clothing, 1, 5, p(1, 2, 100), p(3, 6, 35)),
		shop(205, "Chanel", Clothing, 2, 10, p(1, 2, 1600)),
		shop(206, "Macy's", Clothing, 2, 0, p(2, 3, 150), p(4, 7, 45), p(8, 10, 7)),
		shop(207, "Gap", Clothing, 2, 0, p(2, 4, 250), p(5, 7, 30)),
		shop(208, "Abercrombie & Fitch", Clothing, 4, 5, p(3, 3, 250), p(4, 4, 50)),

		shop(300, "Claire's", Jewelry, 2, 0, p(5, 8, 30), p(9, 10, 10)),
		shop(301, "Jeweler", Jewelry, 2, 0, p(1, 3, 150), p(4, 6, 60), p(7, 8, 20)),
		shop(302, "Tiffany & Co", Jewelry, 3, 15, p(1, 1, 2000), p(2, 2, 100)),

		shop(400, "TV & Hi-Fi", Electronic, 1, 0, p(1, 5, 300), p(6, 7, 170), p(8, 10, 50)),
		shop(401, "Electronics Market", Electronic, 3, 0, p(1, 3, 750), p(4, 7, 40), p(8, 10, 20)),

		{No: 500, Title: "Gentrification", Text: "Poor houses around the lot move up to the local class.", Kind: KindGentrify, Range: 1},
		{No: 501, Title: "Population Growth", Text: "More people move into houses around the lot.", Kind: KindPopulation, Range: 2},
		grow(502, 6, 0),
		grow(503, 3, 30),
		grow(504, 9, -10),
		{No: 505, Title: "Relocation", Text: "New people move in around the lot. They may build a different house type.", Kind: KindRelocate, Range: 1},

		shop(600, "Police Station", Public, 1, 150),
		shop(601, "Hospital", Public, 2, 70),
		shop(602, "Fire Station", Public, 3, 30),

		remove(700, "Cooking Fun", "People cook at home again. Remove a restaurant.", Food),
		remove(701, "Clothing Bankruptcy", "People can't afford clothes. Remove a clothing store.", Clothing),
		remove(702, "Supermarket Bankruptcy", "People stop shopping. Remove a grocery store.", Groceries),
		remove(703, "No Diamonds", "People stop buying diamonds. Remove a jeweler.", Jewelry),
		remove(704, "Electronics Bankruptcy", "People stop buying electronics. Remove an electronics store.", Electronic),
		remove(705, "Public Budget Deficit", "No public money. Remove a police station, fire station or hospital.", Public),

		crime(800, "Dealer on Playground", -105, 9, 10, p(9, 10, 3)),
		crime(801, "Massage Parlor", -55, 7, 10, p(7, 8, 15), p(9, 10, 2)),
		crime(802, "High-Class Escort Place", -5, 1, 4, p(1, 2, 1500), p(3, 4, 200)),
	}
	for _, d := range all {
		defs[d.No] = d
	}
}

// Commercial deck: one of each per block (same as the old game: 207 and 208 are not dealt).
var commercialDeck = []int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100, 101, 102, 103, 104, 105, 106,
	200, 201, 202, 203, 204, 205, 206, 300, 301, 302, 400, 401}

// Misc deck: card no -> copies per block (as in the old game: 500 and 502-504 have 0 copies).
var miscDeck = [][2]int{{501, 15}, {505, 25}, {600, 7}, {601, 7}, {602, 7},
	{700, 3}, {701, 3}, {702, 3}, {703, 3}, {704, 3}, {705, 3}, {800, 5}, {801, 8}, {802, 5}}
