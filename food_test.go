package main

import (
	"testing"
	"time"
)

func TestFood(t *testing.T) {
	for text, want := range map[string]int{
		"Ser gouda w plastrach": 1, "Serwetki papierowe": 0, "Mleko UHT": 1, "Makaron penne": 1, "Ziemniaki": 0,
		"Orzechy włoskie": 1, "masło orzechowe": 3, "Pomidory": 0, "Jajka L": 1, "krem z mąki": 1, "żytni chleb": 1, "ryż": 0, "ryba": 1,
	} {
		if g := findAllergens(text, []string{"gluten", "mleko", "jaja", "orzechy", "orzeszki ziemne", "ryby"}); len(g) != want {
			t.Errorf("%q: %v, oczekiwano %d", text, g, want)
		}
	}
	for n, c := range map[string]string{"Mleko UHT": "uht", "Filet z kurczaka": "mieso", "Sernik": "inne", "Jabłka": "owoce", "Płyn do naczyń": "chemia", "Woda": "napoje", "Wołowina": "mieso"} {
		if g := guessCategory(n); g != c {
			t.Errorf("%s: %s, oczekiwano %s", n, g, c)
		}
	}
	if g := effectiveExpiry("nabial", "2026-12-20", "2026-12-04"); g != "2026-12-07" {
		t.Error("otwarcie powinno skrócić termin:", g)
	}
	if g := effectiveExpiry("nabial", "2026-12-05", "2026-12-04"); g != "2026-12-05" {
		t.Error("otwarcie nie może wydłużyć terminu:", g)
	}
	if g := predictExpiry("mieso", time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)); g != "2026-12-07" {
		t.Error(g)
	}
}
