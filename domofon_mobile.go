package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"time"
)

func (a *app) authMobile(raw string) (*user, error) {
	if len(raw) != 64 {
		return nil, userErr{401, "Zaloguj się."}
	}
	u := &user{}
	err := a.db.QueryRow(`SELECT u.id,u.name,u.color,u.diet,u.allergens,u.ics_url,u.ics_error,u.ics_at
 FROM mobile_sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?`, hash(raw), time.Now().Unix()).
		Scan(&u.ID, &u.Name, &u.Color, &u.Diet, &u.AllergyJ, &u.ICSURL, &u.ICSErr, &u.ICSAt)
	if err == sql.ErrNoRows {
		return nil, userErr{401, "Zaloguj się."}
	}
	u.Allergens = list(u.AllergyJ)
	return u, err
}

func (a *app) loginMobile(r *http.Request) (any, error) {
	id, err := a.loginCredentials(r)
	if err != nil {
		return nil, err
	}
	return a.mobileSession(r, id)
}

func (a *app) mobileSession(r *http.Request, id int64) (any, error) {
	now := time.Now()
	raw, expires := token(32), now.AddDate(0, 1, 0).Unix()
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("DELETE FROM mobile_sessions WHERE expires<=?", now.Unix()); err != nil {
		return nil, err
	}
	if _, err = tx.Exec("INSERT INTO mobile_sessions VALUES(?,?,?)", hash(raw), id, expires); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	limits.forgive(authKey(r))
	return map[string]any{"token": raw, "expires": expires}, nil
}

func (a *app) logoutMobile(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	raw := bearer(r)
	if raw == "" {
		return nil, userErr{401, "Potrzebna jest sesja mobilna."}
	}
	_, err := a.db.Exec("DELETE FROM mobile_sessions WHERE token=?", hash(raw))
	return nil, err
}

var expoToken = regexp.MustCompile(`^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$`)

func (a *app) registerExpo(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	raw := bearer(r)
	if raw == "" {
		return nil, userErr{401, "Potrzebna jest sesja mobilna."}
	}
	var in struct{ Token string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if !expoToken.MatchString(in.Token) {
		return nil, bad("Nieprawidłowy token Expo Push.")
	}
	_, err := a.db.Exec("INSERT INTO expo_devices(token,session) VALUES(?,?) ON CONFLICT(token) DO UPDATE SET session=excluded.session", in.Token, hash(raw))
	return nil, err
}

func (a *app) notifyDomofon(member int64, key, title, body string) {
	a.notifyWithExpo(member, key, title, body, "domofon", 0)
}

func (a *app) notifyWithExpo(member int64, key, title, body, screen string, incident int64) {
	people, err := a.rows("SELECT id FROM users WHERE demo=0 AND (?=0 OR id=?)", member, member)
	if err != nil {
		log.Printf("domofon: powiadomienia: %v", err)
		return
	}
	for _, u := range people {
		a.notify(dbInt(u["id"]), key, title, body)
	}
	devices, err := a.rows(`SELECT d.token FROM expo_devices d JOIN mobile_sessions s ON d.session=s.token
 WHERE s.expires>? AND (?=0 OR s.user_id=?)`, time.Now().Unix(), member, member)
	if err != nil {
		log.Printf("domofon: rejestracje Expo: %v", err)
		return
	}
	if len(devices) > 0 {
		go a.sendExpo(devices, title, screen, incident)
	}
}

func (a *app) sendExpo(devices []map[string]any, title, screen string, incident int64) {
	for len(devices) > 0 {
		batch := devices[:min(len(devices), 100)]
		devices = devices[len(batch):]
		payload := make([]map[string]any, 0, len(batch))
		for _, d := range batch {
			data := map[string]any{"screen": screen}
			if incident > 0 {
				data["incident_id"] = incident
			}
			payload = append(payload, map[string]any{"to": d["token"], "title": title, "body": "Sprawdź zdarzenie w aplikacji.", "channelId": "domofon", "data": data})
		}
		if err := a.sendExpoBatch(payload); err != nil {
			log.Printf("domofon: Expo Push: %v", err)
		}
	}
}

func (a *app) sendExpoBatch(payload []map[string]any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", "https://exp.host/--/api/v2/push/send", bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if key := env("EXPO_ACCESS_TOKEN", ""); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res, err := llmClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	var envelope struct {
		Data []struct {
			Status  string
			Details struct{ Error string }
		}
	}
	if err = json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<20)).Decode(&envelope); err != nil {
		return err
	}
	for i, ticket := range envelope.Data {
		if i < len(payload) && ticket.Details.Error == "DeviceNotRegistered" {
			if _, err = a.db.Exec("DELETE FROM expo_devices WHERE token=?", payload[i]["to"]); err != nil {
				return err
			}
		}
	}
	return nil
}
