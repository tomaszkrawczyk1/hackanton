package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func (a *app) notify(userID int64, key, title, body string) {
	a.notifyAt(userID, key, title, body, a.now())
}

func (a *app) notifyAt(userID int64, key, title, body string, now time.Time) {
	res, err := a.db.Exec(`INSERT INTO notifs(user_id,key,title,body,created) VALUES(?,?,?,?,?)
		ON CONFLICT(user_id,key) DO NOTHING`, userID, key, title, body, now.Unix())
	if err != nil {
		log.Print("zapis powiadomienia: ", err)
		return
	}
	if n, err := res.RowsAffected(); err == nil && n == 1 && a.vapidPub != "" && a.vapidPriv != "" {
		go keepLoopRunning("Web Push", func() {
			a.pushNotification(userID, title, body, pushClient())
		})
	}
}

func pushClient() *http.Client {
	client := safeClient()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return client
}

func (a *app) pushNotification(userID int64, title, body string, client *http.Client) {
	defer client.CloseIdleConnections()
	subs, err := a.rows("SELECT endpoint,sub FROM push WHERE user_id=?", userID)
	if err != nil || len(subs) == 0 {
		return
	}
	type pushPayload struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}
	payload, _ := json.Marshal(pushPayload{title, body})
	if len(payload) > 3900 {
		payload, _ = json.Marshal(pushPayload{title, "Otwórz Domownika, aby zobaczyć szczegóły."})
	}
	options := &webpush.Options{
		HTTPClient: client, Subscriber: "https://dashboard.zxcvbnms.dev/dom/",
		VAPIDPublicKey: a.vapidPub, VAPIDPrivateKey: a.vapidPriv, TTL: 30 * 60,
	}
	for _, row := range subs {
		endpoint, data := textValue(row["endpoint"]), textValue(row["sub"])
		var sub webpush.Subscription
		if err := json.Unmarshal([]byte(data), &sub); err != nil || sub.Endpoint != endpoint || !validPush(endpoint, sub.Keys.Auth, sub.Keys.P256dh) {
			continue
		}
		resp, err := webpush.SendNotification(payload, &sub, options)
		if err != nil {
			continue
		}
		resp.Body.Close()
		if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
			// W międzyczasie przeglądarka mogła odnowić subskrypcję.
			_, err := a.db.Exec("DELETE FROM push WHERE endpoint=? AND user_id=? AND sub=?", endpoint, userID, data)
			if err != nil {
				log.Print("usuwanie subskrypcji push: ", err)
			}
		}
	}
}

var activeCalendarBatches sync.Map

func (a *app) syncDueCalendars(now time.Time) {
	if _, running := activeCalendarBatches.LoadOrStore(a, struct{}{}); running {
		return
	}
	go func() {
		defer activeCalendarBatches.Delete(a)
		keepLoopRunning("synchronizacja kalendarzy", func() {
			users, err := a.rows(`SELECT id FROM users
				WHERE demo=0 AND ics_url<>'' AND (ics_at=0 OR ics_at<=?) ORDER BY id`,
				now.Add(-30*time.Minute).Unix())
			if err != nil {
				log.Print("odczyt kalendarzy: ", err)
				return
			}
			for _, user := range users {
				a.syncCalendar(user["id"].(int64), true)
			}
		})
	}()
}

func (a *app) tick() {
	now := a.now().In(a.loc)
	a.syncDueCalendars(now)
}

func keepLoopRunning(task string, run func()) {
	defer func() {
		if recover() != nil {
			log.Printf("%s: przerwano po błędzie wykonania", task)
		}
	}()
	run()
}

func (a *app) loop(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	keepLoopRunning("harmonogram", a.tick)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			keepLoopRunning("harmonogram", a.tick)
		}
	}
}
