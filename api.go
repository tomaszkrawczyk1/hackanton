package main

import (
	"bytes"
	"crypto/ecdh"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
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

func (a *app) state(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	now := a.now().In(a.loc)
	pres, err := a.presence(now)
	if err != nil {
		return nil, err
	}
	users, err := a.rows("SELECT id,name,color,demo FROM users ORDER BY id")
	if err != nil {
		return nil, err
	}
	for _, x := range users {
		for k, v := range pres[x["id"].(int64)] {
			x[k] = v
		}
	}
	feed, err := a.feedToken(u.ID)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"users": users, "today": now.Format(time.DateOnly), "invite": a.setting("invite"), "vapid": a.vapidPub,
		"me": map[string]any{"id": u.ID, "name": u.Name, "color": u.Color,
			"ics_url": u.ICSURL, "ics_error": u.ICSErr, "ics_at": u.ICSAt, "feed": "cal/" + feed + ".ics"}}
	if out["guard"], err = a.guardState(); err != nil {
		return nil, err
	}
	if out["notifs"], err = a.rows("SELECT id,title,body,created,read FROM notifs WHERE user_id=? ORDER BY id DESC LIMIT 30", u.ID); err != nil {
		return nil, err
	}
	out["events"], err = a.eventsBetween(u.ID, now.AddDate(0, 0, -8).Unix(), now.AddDate(0, 0, 60).Unix())
	return out, err
}

// Tytuły wpisów z cudzych kalendarzy ICS są prywatne.
func (a *app) eventsBetween(viewer, from, to int64) ([]map[string]any, error) {
	return a.rows(`SELECT id,user_id,CASE WHEN source='ics' AND user_id<>? THEN 'Zajęte' ELSE title END title,start,end,source,status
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
		Presence *string
		ICS      *string `json:"ics_url"`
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


func (a *app) addEvent(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Title, Start, End, Source, Status string }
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
	if in.Status == "" {
		in.Status = "away"
	}
	if in.Status != "away" && in.Status != "home" {
		return nil, bad("Nieprawidłowa obecność.")
	}
	_, err := a.db.Exec("INSERT INTO events(user_id,title,start,end,source,status) VALUES(?,?,?,?,?,?)", u.ID, in.Title, s.Unix(), e.Unix(), in.Source, in.Status)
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
