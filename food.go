package main

import (
	"strings"
	"time"
	"unicode"
)

// Ostrożne terminy w dniach: od zakupu i po otwarciu (0 = otwarcie nic nie zmienia).
type shelf struct {
	Days, Open int
}

var shelves = map[string]shelf{
	"nabial": {10, 3}, "uht": {90, 3}, "sery": {21, 7}, "jajka": {21, 0}, "mieso": {3, 1}, "ryby": {2, 1},
	"wedliny": {10, 4}, "warzywa": {7, 3}, "owoce": {7, 2}, "pieczywo": {4, 0}, "mrozonki": {180, 30},
	"suche": {365, 90}, "napoje": {180, 3}, "sosy": {180, 30}, "slodycze": {120, 14}, "gotowe": {4, 1},
	"chemia": {0, 0}, "inne": {30, 7},
}

// Kolejność ma znaczenie: pierwsze trafienie wygrywa.
var catWords = []struct{ cat, words string }{
	{"mrozonki", "mrożon lody"}, {"chemia", "płyn proszek mydł szampon papier ręcznik worki gąbk"},
	{"uht", "uht"}, {"sosy", "ketchup majonez musztard sos dżem miód oliw olej ocet pesto"},
	{"napoje", "sok wod cola piwo napój kaw herbat"},
	{"suche", "makaron ryż kasz mąk cukier sól płatki konserw puszk fasol soczewic penne spaghetti"},
	{"slodycze", "czekolad baton ciast chips żelk cukier"},
	{"sery", "ser sera serek gouda mozzarell parmezan feta camembert"},
	{"nabial", "mlek jogurt śmietan kefir masł twaróg maślan"}, {"jajka", "jaj"},
	{"wedliny", "szynk kiełbas boczek salami parówk kabanos wędlin"},
	{"mieso", "kurczak kurcz filet mięs woł wieprz schab indyk mielon karków"},
	{"ryby", "ryb łoso dorsz tuńczyk śledź makrel pstrąg krewet"},
	{"pieczywo", "chleb bułk bagiet rogal tortill tost"},
	{"gotowe", "pierog pizza zup sałatk gotow hummus"},
	{"owoce", "jabł banan grusz truskaw malin winogr pomarańcz cytryn kiwi borów mandaryn"},
	{"warzywa", "pomid ogór sałat marchew ziemniak cebul papryk brokuł cukini kapust por szpinak czosn pieczark seler"},
}

var allergenWords = map[string]string{
	"gluten":          "gluten chleb bułk bagiet makaron penne spaghetti lasagn mąk pszen żyt jęczm owsian płatk tortill panier ciast pierog kuskus bulgur naleśnik tost piw sojow krakers grzank mann",
	"mleko":           "mlek mlecz laktoz kazein serwat sernik ser sera serem sery serek serka jogurt śmietan masł kefir twaróg twarog gouda mozzarell parmezan feta cheddar camembert maślan ricott",
	"jaja":            "jaj majonez omlet",
	"orzechy":         "orzech migdał nerkow pistac pekan nutell marcepan laskow włosk makadam",
	"orzeszki ziemne": "arachid orzeszk fistasz orzechow peanut",
	"soja":            "soj tofu edamame miso",
	"ryby":            "ryb łoso tuńczyk dorsz makrel śled sardyn anchois pstrąg mintaj worcester",
	"skorupiaki":      "krewet krab homar rak raki małż kalmar",
	"seler":           "seler bulion włoszczyz kostk rosół rosoł",
	"gorczyca":        "gorczyc musztard",
	"sezam":           "sezam tahini hummus humus",
}

func tokens(s string) []string {
	s = strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, s)
	return strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) })
}

// Krótkie słowa (do 3 liter) muszą pasować dokładnie, np. „ser” nie łapie „serwetki”.
func matches(toks []string, words string) bool {
	for _, w := range strings.Fields(words) {
		exact := len([]rune(w)) <= 3 && w != "jaj" && w != "soj" && w != "mąk" && w != "ryb" && w != "żyt" && w != "wod" && w != "kaw" && w != "woł" && w != "zup"
		for _, t := range toks {
			if t == w || (!exact && strings.HasPrefix(t, w)) {
				return true
			}
		}
	}
	return false
}

func guessCategory(name string) string {
	t := tokens(name)
	for _, c := range catWords {
		if matches(t, c.words) {
			return c.cat
		}
	}
	return "inne"
}

func findAllergens(text string, wanted []string) []string {
	t, out := tokens(text), []string{}
	for _, a := range wanted {
		if matches(t, allergenWords[a]) {
			out = append(out, a)
		}
	}
	return out
}

func predictExpiry(cat string, from time.Time) string {
	if d := shelves[cat].Days; d > 0 {
		return from.AddDate(0, 0, d).Format(time.DateOnly)
	}
	return ""
}

// Termin, który naprawdę obowiązuje: wcześniejszy z daty ważności i limitu po otwarciu.
func effectiveExpiry(cat, expiry, opened string) string {
	o, err := time.Parse(time.DateOnly, opened)
	if err != nil || shelves[cat].Open == 0 {
		return expiry
	}
	after := o.AddDate(0, 0, shelves[cat].Open).Format(time.DateOnly)
	if expiry == "" || after < expiry {
		return after
	}
	return expiry
}
