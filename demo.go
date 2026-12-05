package main

import (
	"database/sql"
	"fmt"
	"net/http"
	"time"
)

// Dane przykładowe mają demo=1, więc da się je usunąć bez ruszania prawdziwych.
func (a *app) loadDemo(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	now := a.now().In(a.loc)
	day := func(n int) string { return now.AddDate(0, 0, n).Format(time.DateOnly) }
	at := func(n, h int) int64 {
		return time.Date(now.Year(), now.Month(), now.Day()+n, h, 0, 0, 0, a.loc).Unix()
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := deleteDemo(tx); err != nil {
		return nil, err
	}
	ins := func(q string, args ...any) int64 {
		if err != nil {
			return 0
		}
		res, e := tx.Exec(q, args...)
		if err = e; e != nil {
			return 0
		}
		id, idErr := res.LastInsertId()
		err = idErr
		return id
	}
	newUser := func(name, color, diet, al string) int64 {
		return ins("INSERT INTO users(name,color,diet,allergens,demo) VALUES(?,?,?,?,1)", name, color, diet, al)
	}
	ola := newUser("Ola (demo)", "#8a4fb0", "wegetariańska", `["orzechy"]`)
	kuba := newUser("Kuba (demo)", "#2f8f5b", "", `[]`)
	zosia := newUser("Zosia (demo)", "#d4608a", "", `[]`)
	for weekday := 1; weekday <= 5; weekday++ {
		for _, slot := range []struct {
			id                int64
			start, end, title string
		}{
			{ola, "08:00", "16:30", "Praca"},
			{kuba, "09:00", "17:30", "Praca"},
			{zosia, "08:00", "15:00", "Plan lekcji"},
		} {
			ins("INSERT INTO fixed_schedules(user_id,weekday,start,end,title,status,demo) VALUES(?,?,?,?,?,'away',1)",
				slot.id, weekday, slot.start, slot.end, slot.title)
		}
	}
	for _, visitor := range []struct{ name, purpose, action, instructions string }{
		{"InPost", "Dostawa paczki", "leave_package", "Proszę zostawić paczkę przy drzwiach."},
		{"Koleżanki Zosi", "Spotkanie z Zosią", "open", "Zosia na was czeka."},
	} {
		ins("INSERT INTO expected_visitors(user_id,name,purpose,start,end,action,instructions,demo) VALUES(?,?,?,?,?,?,?,1)",
			u.ID, visitor.name, visitor.purpose, now.Unix(), now.Add(24*time.Hour).Unix(), visitor.action, visitor.instructions)
	}
	rec := ins("INSERT INTO receipts(store,date,user_id,demo) VALUES('Biedronka',?,?,1)", day(0), u.ID)
	for _, p := range []struct {
		name, qty, cat string
		price, exp     int
		opened         string
		left           int
		owner          any
		locked         bool
	}{
		{"Filet z kurczaka", "0,642 kg", "mieso", 1112, 1, "", 100, nil, false},
		{"Jogurt naturalny", "400 g", "nabial", 399, 0, day(-2), 40, nil, false},
		{"Pomidory malinowe", "0,41 kg", "warzywa", 533, 3, "", 70, nil, false},
		{"Ser gouda w plastrach", "150 g", "sery", 599, 12, day(-1), 60, nil, false},
		{"Sernik", "1 szt.", "gotowe", 1499, 2, "", 80, ola, true},
		{"Mleko UHT 3,2%", "1 l", "uht", 349, 60, "", 100, nil, false},
		{"Jajka L", "10 szt.", "jajka", 1199, 15, "", 70, nil, false},
		{"Makaron penne", "500 g", "suche", 429, 300, "", 100, nil, false},
		{"Cola zero", "1,5 l", "napoje", 699, 90, "", 100, kuba, true},
		{"Chleb żytni", "500 g", "pieczywo", 479, 2, "", 50, nil, false},
		{"Płyn do naczyń", "900 ml", "chemia", 749, 0, "", 90, nil, false},
	} {
		exp := day(p.exp)
		if p.cat == "chemia" {
			exp = ""
		}
		ins("INSERT INTO products(name,qty,category,price,receipt_id,expiry,estimated,opened,left_pct,owner_id,locked,demo) VALUES(?,?,?,?,?,?,1,?,?,?,?,1)",
			p.name, p.qty, p.cat, p.price, rec, exp, p.opened, p.left, p.owner, p.locked)
	}
	ins("INSERT INTO products(name,category,price,receipt_id,status,trashed_on,demo) VALUES('Filet z łososia','ryby',3299,?,'trashed',?,1)", rec, day(0))
	for i := range 5 {
		ins("INSERT INTO events(user_id,title,start,end,demo) VALUES(?,'Zajęcia',?,?,1)", ola, at(i, 9), at(i, 15))
		ins("INSERT INTO events(user_id,title,start,end,demo) VALUES(?,'Praca',?,?,1)", kuba, at(i, 12), at(i, 20))
	}
	ins("INSERT INTO shopping(name,price,reason,demo) VALUES('Masło',749,'skończyło się',1)")
	ania := ins("INSERT INTO guard_devices(name,demo) VALUES('Pani Ania (sprzątanie)',1)")
	ins("INSERT INTO guard_devices(name,demo) VALUES('Babcia Halina',1)")
	// Ola is home; connecting her phone during a countdown would skip its checks, so then she stays away.
	olaPhone := ins(`INSERT INTO guard_devices(user_id,connected,demo) VALUES(?,
		coalesce((SELECT value FROM settings WHERE key='guard_status'),'idle')<>'counting',1)`, ola)
	kubaPhone := ins("INSERT INTO guard_devices(user_id,demo) VALUES(?,1)", kuba)
	var delay string
	tx.QueryRow("SELECT value FROM settings WHERE key='guard_delay'").Scan(&delay)
	countdown := fmt.Sprintf("Wejście, nikogo z domowników nie ma. Odliczanie %d s.", guardDelay(delay))
	ago := func(min int) int64 { return a.now().Add(-time.Duration(min) * time.Minute).Unix() }
	for _, e := range []struct {
		kind, text string
		min        int
		device     any
	}{
		{"wifi", "Telefon: Kuba (demo) rozłącza się z Wi-Fi.", 300, kubaPhone},
		{"countdown", countdown, 240, nil},
		{"guest", "Gość: Pani Ania (sprzątanie). Odliczanie przerwane, bez alarmu.", 240, ania},
		{"wifi", "Pani Ania (sprzątanie) rozłącza się z Wi-Fi.", 120, ania},
		{"countdown", countdown, 50, nil},
		{"ok", "Telefon: Ola (demo) w domu. Odliczanie przerwane.", 50, olaPhone},
	} {
		ins("INSERT INTO guard_log(kind,text,created,device_id,demo) VALUES(?,?,?,?,1)", e.kind, e.text, ago(e.min), e.device)
	}
	if err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func (a *app) dropDemo(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := deleteDemo(tx); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func deleteDemo(tx *sql.Tx) error {
	if _, err := tx.Exec("UPDATE products SET locked=0 WHERE owner_id IN (SELECT id FROM users WHERE demo=1)"); err != nil {
		return err
	}
	for _, t := range []string{"products", "receipts", "events", "meals", "shopping", "guard_log", "guard_devices", "fixed_schedules", "expected_visitors", "users"} {
		if _, err := tx.Exec("DELETE FROM " + t + " WHERE demo=1"); err != nil {
			return err
		}
	}
	return nil
}
