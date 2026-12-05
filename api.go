package main

import (
	"bytes"
	"crypto/ecdh"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func (a *app) presence(now time.Time) (map[int64]map[string]any, error) {
	now = now.In(a.loc)
	rows, err := a.db.Query(`SELECT u.id,u.presence,u.presence_at,e.start,e.end FROM users u
		LEFT JOIN events e ON e.user_id=u.id AND e.hidden=0 AND e.end>? AND e.end>e.start
		ORDER BY u.id,e.start`, now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]map[string]any{}
	for rows.Next() {
		var id, at int64
		var p string
		var start, end sql.NullInt64
		if err := rows.Scan(&id, &p, &at, &start, &end); err != nil {
			return nil, err
		}
		st := out[id]
		until := now.Unix()
		if st == nil {
			manual := (p == "home" || p == "away") && time.Unix(at, 0).In(a.loc).Format(time.DateOnly) == now.Format(time.DateOnly)
			status := "home"
			if manual {
				status = p
			}
			st = map[string]any{"status": status, "until": int64(0), "manual": manual}
			out[id] = st
		} else {
			until = max(until, dbInt(st["until"]))
		}
		if st["manual"] == false && start.Valid && end.Valid && start.Int64 <= until {
			st["status"], st["until"] = "away", max(until, end.Int64)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// A trusted phone in the guard's Wi-Fi means home, unless presence was set by hand today.
	// A disconnected phone changes nothing: in the simulation all phones start disconnected.
	online, err := a.rows("SELECT user_id FROM guard_devices WHERE user_id IS NOT NULL AND connected=1")
	if err != nil {
		return nil, err
	}
	for _, st := range out {
		st["wifi"] = false
	}
	for _, d := range online {
		if st := out[dbInt(d["user_id"])]; st != nil {
			st["wifi"] = true
			if st["manual"] == false {
				st["status"], st["until"] = "home", int64(0)
			}
		}
	}
	return out, nil
}

func (a *app) products() ([]map[string]any, error) {
	ps, err := a.rows("SELECT id,name,qty,category,price,receipt_id,expiry,estimated,opened,left_pct,owner_id,locked FROM products WHERE status='active' ORDER BY id")
	for _, p := range ps {
		p["effective"] = effectiveExpiry(textValue(p["category"]), textValue(p["expiry"]), textValue(p["opened"]))
	}
	return ps, err
}

// monthRange returns the first day of this month and of the next one.
func (a *app) monthRange() (string, string) {
	now := a.now().In(a.loc)
	first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, a.loc)
	return first.Format(time.DateOnly), first.AddDate(0, 1, 0).Format(time.DateOnly)
}

// wasted returns the value of food thrown away this month.
func (a *app) wasted() (int64, error) {
	first, next := a.monthRange()
	var sum int64
	err := a.db.QueryRow(`SELECT coalesce(sum(price*left_pct),0)/100 FROM products
		WHERE status='trashed' AND category<>'chemia' AND price>0 AND trashed_on>=? AND trashed_on<?`, first, next).Scan(&sum)
	return sum, err
}

func (a *app) spending() (int64, map[string]int64, error) {
	by, total := map[string]int64{}, int64(0)
	first, next := a.monthRange()
	rows, err := a.db.Query("SELECT p.category,sum(p.price) FROM products p JOIN receipts r ON r.id=p.receipt_id WHERE r.date>=? AND r.date<? GROUP BY 1", first, next)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var category string
		var sum int64
		if err := rows.Scan(&category, &sum); err != nil {
			return 0, nil, err
		}
		if (sum > 0 && total > math.MaxInt64-sum) || (sum < 0 && total < math.MinInt64-sum) {
			return 0, nil, fmt.Errorf("suma paragonów poza zakresem")
		}
		by[category] = sum
		total += sum
	}
	return total, by, rows.Err()
}

func (a *app) budget() int64 {
	var b int64
	json.Unmarshal([]byte(a.setting("budget")), &b)
	return b
}

func (a *app) state(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	now := a.now().In(a.loc)
	pres, err := a.presence(now)
	if err != nil {
		return nil, err
	}
	users, err := a.rows("SELECT id,name,color,diet,allergens,demo FROM users ORDER BY id")
	if err != nil {
		return nil, err
	}
	for _, x := range users {
		x["allergens"] = list(textValue(x["allergens"]))
		for k, v := range pres[x["id"].(int64)] {
			x[k] = v
		}
	}
	feed, err := a.feedToken(u.ID)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"users": users, "today": now.Format(time.DateOnly), "invite": a.setting("invite"), "vapid": a.vapidPub,
		"equipment": list(a.setting("equipment")), "budget": a.budget(),
		"me": map[string]any{"id": u.ID, "name": u.Name, "color": u.Color, "diet": u.Diet, "allergens": u.Allergens,
			"ics_url": u.ICSURL, "ics_error": u.ICSErr, "ics_at": u.ICSAt, "feed": "cal/" + feed + ".ics"}}
	if out["guard"], err = a.guardState(); err != nil {
		return nil, err
	}
	if out["products"], err = a.products(); err != nil {
		return nil, err
	}
	if out["spent"], out["spent_by_category"], err = a.spending(); err != nil {
		return nil, err
	}
	if out["wasted"], err = a.wasted(); err != nil {
		return nil, err
	}
	for k, q := range map[string]string{
		"meals":    "SELECT id,title,created,by_id FROM meals ORDER BY id DESC",
		"shopping": "SELECT id,name,price,reason,done FROM shopping ORDER BY done,id",
	} {
		if out[k], err = a.rows(q); err != nil {
			return nil, err
		}
	}
	if out["notifs"], err = a.rows("SELECT id,title,body,created,read FROM notifs WHERE user_id=? ORDER BY id DESC LIMIT 30", u.ID); err != nil {
		return nil, err
	}
	out["events"], err = a.eventsBetween(u.ID, now.AddDate(0, 0, -8).Unix(), now.AddDate(0, 0, 60).Unix())
	return out, err
}

// Tytuły wpisów z cudzych kalendarzy ICS są prywatne.
func (a *app) eventsBetween(viewer, from, to int64) ([]map[string]any, error) {
	return a.rows(`SELECT id,user_id,CASE WHEN source='ics' AND user_id<>? THEN 'Zajęte' ELSE title END title,start,end,source
		FROM events WHERE hidden=0 AND end>? AND start<? ORDER BY start`, viewer, from, to)
}

func (a *app) listEvents(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	from, err1 := strconv.ParseInt(r.URL.Query().Get("from"), 10, 64)
	to, err2 := strconv.ParseInt(r.URL.Query().Get("to"), 10, 64)
	if err1 != nil || err2 != nil || to <= from || to-from > 62*86400 {
		return nil, bad("Nieprawidłowy zakres dat.")
	}
	events, err := a.eventsBetween(u.ID, from, to)
	return map[string]any{"events": events}, err
}

func (a *app) patchMe(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		Diet, Presence *string
		ICS            *string `json:"ics_url"`
		Allergens      *[]string
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Presence != nil && *in.Presence != "" && *in.Presence != "home" && *in.Presence != "away" {
		return nil, bad("Nieznany status.")
	}
	var link string
	if in.ICS != nil {
		link = strings.TrimSpace(*in.ICS)
		if strings.HasPrefix(strings.ToLower(link), "webcal://") {
			link = "https://" + link[len("webcal://"):]
		}
		if link != "" {
			p, err := url.Parse(link)
			if err != nil || len(link) > 4096 || checkPublicHTTPS(p) != nil {
				return nil, errCalendarAddress
			}
		}
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if in.Diet != nil {
		if _, err := tx.Exec("UPDATE users SET diet=? WHERE id=?", clip(*in.Diet, 200), u.ID); err != nil {
			return nil, err
		}
	}
	if in.Allergens != nil {
		valid := []string{}
		seen := map[string]bool{}
		for _, x := range *in.Allergens {
			if allergenWords[x] != "" && !seen[x] {
				valid = append(valid, x)
				seen[x] = true
			}
		}
		data, _ := json.Marshal(valid)
		if _, err := tx.Exec("UPDATE users SET allergens=? WHERE id=?", string(data), u.ID); err != nil {
			return nil, err
		}
	}
	if in.Presence != nil {
		if _, err := tx.Exec("UPDATE users SET presence=?,presence_at=? WHERE id=?", *in.Presence, a.now().Unix(), u.ID); err != nil {
			return nil, err
		}
	}
	if in.ICS != nil {
		if _, err := tx.Exec(`DELETE FROM events WHERE user_id=? AND source='ics' AND hidden=0 AND uid LIKE 'url:%'
			AND EXISTS (SELECT 1 FROM users WHERE id=? AND ics_url<>?)`, u.ID, u.ID, link); err != nil {
			return nil, err
		}
		if _, err := tx.Exec("UPDATE users SET ics_url=?,ics_error='',ics_at=0,ics_revision=ics_revision+1 WHERE id=?", link, u.ID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if in.ICS != nil && link != "" {
		a.syncDueCalendars(a.now())
	}
	return nil, nil
}

func (a *app) uploadICS(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	if media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || media != "text/calendar" {
		return nil, userErr{415, "Wybierz plik .ics."}
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 5<<20))
	if err != nil {
		return nil, userErr{413, "Plik jest za duży (maks. 5 MB)."}
	}
	n, err := a.importICS(u.ID, bytes.NewReader(data), "file:")
	if err != nil {
		return nil, bad("Nie udało się odczytać tego pliku. Czy to na pewno kalendarz .ics?")
	}
	return map[string]any{"ok": true, "count": n}, nil
}

func (a *app) patchSettings(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		Equipment *[]string
		Budget    *int64
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Budget != nil && (*in.Budget < 0 || *in.Budget > 1e9) {
		return nil, bad("Nieprawidłowy budżet.")
	}
	data, _ := json.Marshal(in.Equipment)
	if len(data) > 4000 {
		return nil, bad("Za dużo urządzeń.")
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if in.Equipment != nil {
		if err := setSetting(tx, "equipment", string(data)); err != nil {
			return nil, err
		}
	}
	if in.Budget != nil {
		if err := setSetting(tx, "budget", fmt.Sprint(*in.Budget)); err != nil {
			return nil, err
		}
	}
	return nil, tx.Commit()
}

func (a *app) scan(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	mime := r.Header.Get("Content-Type")
	if mime != "image/jpeg" && mime != "image/png" && mime != "image/webp" {
		return nil, userErr{415, "Wybierz zdjęcie paragonu."}
	}
	img, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 6<<20))
	if err != nil {
		return nil, userErr{413, "Zdjęcie jest za duże."}
	}
	return a.readReceipt(r.Context(), img, mime)
}

type productIn struct {
	Name, Qty, Category, Expiry string
	Price                       float64
	Estimated, Locked           bool
	OwnerID                     *int64 `json:"owner_id"`
}

type execer interface {
	QueryRow(string, ...any) *sql.Row
	Exec(string, ...any) (sql.Result, error)
}

func (a *app) insertProduct(db execer, p productIn, receipt any, bought time.Time) error {
	p.Name = clip(p.Name, 120)
	if p.Name == "" {
		return bad("Podaj nazwę produktu.")
	}
	if math.IsNaN(p.Price) || math.Abs(p.Price) > 100000 {
		return bad("Nieprawidłowa cena: %s", p.Name)
	}
	if _, ok := shelves[p.Category]; !ok {
		p.Category = guessCategory(p.Name)
	}
	if p.Expiry == "" {
		p.Expiry, p.Estimated = predictExpiry(p.Category, bought), true
	} else if _, err := time.Parse(time.DateOnly, p.Expiry); err != nil {
		return bad("Nieprawidłowa data: %s", p.Name)
	}
	if err := checkOwner(db, p.OwnerID); err != nil {
		return err
	}
	_, err := db.Exec("INSERT INTO products(name,qty,category,price,receipt_id,expiry,estimated,owner_id,locked) VALUES(?,?,?,?,?,?,?,?,?)",
		p.Name, clip(p.Qty, 40), p.Category, int64(math.Round(p.Price*100)), receipt, p.Expiry, p.Estimated, p.OwnerID, p.Locked && p.OwnerID != nil)
	return err
}

func (a *app) saveReceipt(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		Store, Date string
		Items       []productIn
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	day, err := time.ParseInLocation(time.DateOnly, in.Date, a.loc)
	if err != nil {
		return nil, bad("Nieprawidłowa data paragonu.")
	}
	if len(in.Items) == 0 || len(in.Items) > 300 {
		return nil, bad("Zaznacz przynajmniej jeden produkt.")
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	res, err := tx.Exec("INSERT INTO receipts(store,date,user_id) VALUES(?,?,?)", clip(in.Store, 80), in.Date, u.ID)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	for _, p := range in.Items {
		if err := a.insertProduct(tx, p, id, day); err != nil {
			return nil, err
		}
	}
	// Same store, day, number of items and total means the same receipt. One item is too little to tell.
	var duplicate bool
	err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM receipts r JOIN products p ON p.receipt_id=r.id
		WHERE r.id<>? AND r.date=? AND r.store=? COLLATE NOCASE GROUP BY r.id
		HAVING count(*)>1 AND (count(*),sum(p.price))=(SELECT count(*),sum(price) FROM products WHERE receipt_id=?))`,
		id, in.Date, clip(in.Store, 80), id).Scan(&duplicate)
	if err != nil {
		return nil, err
	}
	if duplicate {
		return nil, userErr{409, "Ten paragon jest już zapisany."}
	}
	return nil, tx.Commit()
}

func (a *app) addProduct(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in productIn
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	in.Price, in.Estimated = 0, false
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := a.insertProduct(tx, in, nil, a.now().In(a.loc)); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func checkOwner(db execer, id *int64) error {
	if id == nil {
		return nil
	}
	var found int64
	err := db.QueryRow("SELECT id FROM users WHERE id=?", *id).Scan(&found)
	if err == sql.ErrNoRows {
		return bad("Nieznany właściciel produktu.")
	}
	return err
}

type productAccess struct {
	owner  sql.NullInt64
	locked bool
	status string
	left   int
}

func canTouch(db execer, id int64, u *user) (productAccess, error) {
	var p productAccess
	var name string
	err := db.QueryRow(`SELECT p.owner_id,p.locked,p.status,p.left_pct,coalesce(u.name,'')
		FROM products p LEFT JOIN users u ON u.id=p.owner_id WHERE p.id=?`, id).Scan(&p.owner, &p.locked, &p.status, &p.left, &name)
	if err == sql.ErrNoRows {
		return p, userErr{404, "Tego produktu już nie ma."}
	}
	if err == nil && p.locked && p.owner.Valid && p.owner.Int64 != u.ID {
		return p, userErr{403, "Nie ruszać! Właściciel: " + name + "."}
	}
	return p, err
}

func (a *app) patchProduct(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in map[string]json.RawMessage
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	id := pathID(r)
	p, err := canTouch(tx, id, u)
	if err != nil {
		return nil, err
	}
	set, args := []string{}, []any{}
	add := func(col string, v any) { set = append(set, col+"=?"); args = append(args, v) }
	explicitStatus := false
	for k, raw := range in {
		isNull := string(raw) == "null"
		switch k {
		case "name", "expiry", "status":
			var v string
			if isNull || json.Unmarshal(raw, &v) != nil {
				return nil, bad("Nieprawidłowa wartość: %s", k)
			}
			switch k {
			case "name":
				if v = clip(v, 120); v == "" {
					return nil, bad("Podaj nazwę produktu.")
				}
				add(k, v)
			case "expiry":
				if _, err := time.Parse(time.DateOnly, v); err != nil {
					return nil, bad("Nieprawidłowa data.")
				}
				add(k, v)
				add("estimated", 0)
			case "status":
				if v != "used" && v != "trashed" {
					return nil, bad("Nieprawidłowy status.")
				}
				p.status, explicitStatus = v, true
				if v == "trashed" {
					set = append(set, "trashed_on=CASE WHEN status='trashed' THEN trashed_on ELSE ? END")
					args = append(args, a.now().In(a.loc).Format(time.DateOnly))
				}
			}
		case "left_pct":
			if isNull || json.Unmarshal(raw, &p.left) != nil || p.left < 0 || p.left > 100 {
				return nil, bad("Nieprawidłowa ilość.")
			}
			add(k, p.left)
		case "owner_id":
			var owner *int64
			if json.Unmarshal(raw, &owner) != nil {
				return nil, bad("Nieprawidłowy właściciel.")
			}
			if err := checkOwner(tx, owner); err != nil {
				return nil, err
			}
			p.owner.Valid = owner != nil
			add(k, owner)
		case "locked":
			if isNull || json.Unmarshal(raw, &p.locked) != nil {
				return nil, bad("Nieprawidłowa blokada.")
			}
		case "opened":
			var v bool
			if isNull || json.Unmarshal(raw, &v) != nil {
				return nil, bad("Nieprawidłowy znacznik otwarcia.")
			}
			if v {
				set = append(set, "opened=CASE WHEN opened='' THEN ? ELSE opened END")
				args = append(args, a.now().In(a.loc).Format(time.DateOnly))
			} else {
				add(k, "")
			}
		default:
			return nil, bad("Nieprawidłowa wartość: %s", k)
		}
	}
	if explicitStatus || in["left_pct"] != nil {
		if !explicitStatus && p.left == 0 && p.status == "active" {
			p.status = "used"
		}
		add("status", p.status)
	}
	if in["locked"] != nil || in["owner_id"] != nil {
		add("locked", p.locked && p.owner.Valid)
	}
	if len(set) > 0 {
		if _, err := tx.Exec("UPDATE products SET "+strings.Join(set, ",")+" WHERE id=?", append(args, id)...); err != nil {
			return nil, err
		}
	}
	return nil, tx.Commit()
}

func (a *app) deleteProduct(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	id := pathID(r)
	if _, err := canTouch(tx, id, u); err != nil {
		return nil, err
	}
	if _, err := tx.Exec("DELETE FROM products WHERE id=?", id); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func (a *app) addMeal(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		Title string
		Uses  []struct {
			ID   int64
			Left *int `json:"left_pct"`
		}
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if clip(in.Title, 120) == "" {
		return nil, bad("Podaj nazwę dania.")
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := a.now().In(a.loc)
	today := now.Format(time.DateOnly)
	seen := map[int64]bool{}
	for _, x := range in.Uses {
		p, err := canTouch(tx, x.ID, u)
		if err != nil {
			return nil, err
		}
		if x.Left == nil || seen[x.ID] || p.status != "active" || *x.Left < 0 || *x.Left > p.left {
			return nil, bad("Nieprawidłowa pozostała ilość produktu lub produkt jest już zużyty.")
		}
		seen[x.ID] = true
		left := *x.Left
		// Napoczęty produkt liczy się od teraz jako otwarty.
		if _, err := tx.Exec(`UPDATE products SET opened=CASE WHEN opened='' AND ?<left_pct THEN ? ELSE opened END,
			status=CASE WHEN ?=0 THEN 'used' ELSE status END, left_pct=? WHERE id=?`, left, today, left, left, x.ID); err != nil {
			return nil, err
		}
	}
	if _, err := tx.Exec("INSERT INTO meals(title,created,by_id) VALUES(?,?,?)", clip(in.Title, 120), now.Unix(), u.ID); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func (a *app) addEvent(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Title, Start, End, Source string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	s, e, valid := a.eventTimes(in.Start, in.End)
	if !valid {
		return nil, bad("Koniec musi być po początku.")
	}
	if in.Title = clip(in.Title, 100); in.Title == "" {
		return nil, bad("Podaj nazwę.")
	}
	if in.Source != "chat" {
		in.Source = "manual"
	}
	_, err := a.db.Exec("INSERT INTO events(user_id,title,start,end,source) VALUES(?,?,?,?,?)", u.ID, in.Title, s.Unix(), e.Unix(), in.Source)
	return nil, err
}

func (a *app) eventTimes(start, end string) (time.Time, time.Time, bool) {
	const layout = "2006-01-02T15:04"
	parse := func(value string) (time.Time, error) {
		t, err := time.ParseInLocation(layout, value, a.loc)
		// Lista godzin w API nie ma offsetu. W powtórzonej godzinie
		// wybieramy jej pierwsze wystąpienie.
		if earlier := t.Add(-time.Hour); err == nil && earlier.Format(layout) == value {
			return earlier, nil
		}
		return t, err
	}
	s, e1 := parse(start)
	e, e2 := parse(end)
	return s, e, e1 == nil && e2 == nil && s.Format(layout) == start && e.Format(layout) == end && e.After(s) && !e.After(s.AddDate(0, 0, 31))
}

// Wpis z zewnętrznego kalendarza ukrywamy, żeby nie wrócił przy synchronizacji.
func (a *app) deleteEvent(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	id := pathID(r)
	var owner int64
	var source string
	err = tx.QueryRow("SELECT user_id,source FROM events WHERE id=?", id).Scan(&owner, &source)
	if err == sql.ErrNoRows {
		return nil, userErr{404, "Tego wydarzenia już nie ma."}
	}
	if err != nil {
		return nil, err
	}
	if owner != u.ID {
		return nil, userErr{403, "Możesz usunąć tylko własne wydarzenia."}
	}
	query := "DELETE FROM events WHERE id=?"
	if source == "ics" {
		query = "UPDATE events SET hidden=1 WHERE id=?"
	}
	if _, err := tx.Exec(query, id); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

type shopItem struct {
	Name   string `json:"name"`
	Price  int64  `json:"price"`
	Reason string `json:"reason"`
}

func (a *app) addShopping(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Items []shopItem }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for i, x := range in.Items {
		if clip(x.Name, 100) == "" || i >= 100 {
			continue
		}
		if _, err := tx.Exec("INSERT INTO shopping(name,price,reason) VALUES(?,?,?)", clip(x.Name, 100), min(max(x.Price, 0), 1e9), clip(x.Reason, 200)); err != nil {
			return nil, err
		}
	}
	return nil, tx.Commit()
}

func (a *app) patchShopping(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Done *bool }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Done == nil {
		return nil, bad("Podaj status pozycji.")
	}
	_, err := a.db.Exec("UPDATE shopping SET done=? WHERE id=?", *in.Done, pathID(r))
	return nil, err
}

// shoppingToFridge turns a bought item into a product. Deleting the item first makes a repeated request fail.
func (a *app) shoppingToFridge(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var name string
	var price, demo int64
	err = tx.QueryRow("DELETE FROM shopping WHERE id=? AND done=1 RETURNING name,price,demo", pathID(r)).Scan(&name, &price, &demo)
	if err == sql.ErrNoRows {
		return nil, userErr{404, "Tej pozycji nie ma już wśród kupionych."}
	}
	if err != nil {
		return nil, err
	}
	if err := a.insertProduct(tx, productIn{Name: name, Price: float64(price) / 100}, nil, a.now().In(a.loc)); err != nil {
		return nil, err
	}
	if _, err := tx.Exec("UPDATE products SET demo=? WHERE id=last_insert_rowid()", demo); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

func (a *app) addPush(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		Endpoint string `json:"endpoint"`
		Keys     struct {
			P256dh string `json:"p256dh"`
			Auth   string `json:"auth"`
		} `json:"keys"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if !validPush(in.Endpoint, in.Keys.Auth, in.Keys.P256dh) {
		return nil, bad("Nieprawidłowa subskrypcja powiadomień.")
	}
	j, _ := json.Marshal(in)
	res, err := a.db.Exec(`INSERT INTO push(endpoint,user_id,sub) SELECT ?,?,?
		WHERE (SELECT count(*) FROM push WHERE user_id=?)<20 OR EXISTS (SELECT 1 FROM push WHERE endpoint=? AND user_id=?)
		ON CONFLICT(endpoint) DO UPDATE SET
		user_id=excluded.user_id,sub=excluded.sub WHERE push.user_id=excluded.user_id OR push.sub=excluded.sub`, in.Endpoint, u.ID, string(j), u.ID, in.Endpoint, u.ID)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		if err != nil {
			return nil, err
		}
		return nil, userErr{409, "Osiągnięto limit subskrypcji lub subskrypcja należy do innego domownika."}
	}
	return nil, nil
}

func validPush(raw, auth, key string) bool {
	endpoint, err := url.Parse(raw)
	if err != nil || len(raw) > 4096 || checkPublicHTTPS(endpoint) != nil || endpoint.Fragment != "" || len(auth) > 24 || len(key) > 88 {
		return false
	}
	secret, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(auth, "="))
	if err != nil || len(secret) != 16 {
		return false
	}
	data, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(key, "="))
	if err != nil {
		return false
	}
	_, err = ecdh.P256().NewPublicKey(data)
	return err == nil
}

func (a *app) readNotifs(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	_, err := a.db.Exec("UPDATE notifs SET read=1 WHERE user_id=?", u.ID)
	return nil, err
}
