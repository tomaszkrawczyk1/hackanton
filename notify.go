package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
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

func (a *app) expiryNotifications(now time.Time) error {
	now = now.In(a.loc)
	if now.Hour() < 8 {
		return nil
	}
	today, tomorrow := now.Format(time.DateOnly), now.AddDate(0, 0, 1).Format(time.DateOnly)
	key := "expiry:" + today
	users, err := a.rows(`SELECT id FROM users WHERE demo=0 AND NOT EXISTS
		(SELECT 1 FROM notifs WHERE user_id=users.id AND key=?)`, key)
	if err != nil || len(users) == 0 {
		return err
	}
	products, err := a.rows(`SELECT name,category,expiry,opened,owner_id FROM products
		WHERE status='active' ORDER BY name,id`)
	if err != nil {
		return err
	}
	type dueProduct struct {
		name, expiry string
		owner        any
	}
	due := make([]dueProduct, 0)
	for _, product := range products {
		expiry := effectiveExpiry(textValue(product["category"]), textValue(product["expiry"]), textValue(product["opened"]))
		if expiry != "" && expiry <= tomorrow {
			due = append(due, dueProduct{textValue(product["name"]), expiry, product["owner_id"]})
		}
	}
	for _, user := range users {
		id := user["id"].(int64)
		var expired, todayNames, tomorrowNames []string
		for _, product := range due {
			if product.owner != nil && product.owner != id {
				continue
			}
			switch {
			case product.expiry < today:
				expired = append(expired, product.name)
			case product.expiry == today:
				todayNames = append(todayNames, product.name)
			default:
				tomorrowNames = append(tomorrowNames, product.name)
			}
		}
		parts := make([]string, 0, 4)
		for _, group := range []struct {
			label string
			names []string
		}{{"Po terminie", expired}, {"Dziś", todayNames}, {"Jutro", tomorrowNames}} {
			if len(group.names) != 0 {
				parts = append(parts, group.label+": "+strings.Join(group.names, ", ")+".")
			}
		}
		if len(parts) != 0 {
			parts = append(parts, "Zużyj albo wyrzuć.")
			a.notifyAt(id, key, "Terminy produktów", strings.Join(parts, " "), now)
		}
	}
	return nil
}

func (a *app) mealNotifications(now time.Time) error {
	now = now.In(a.loc)
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, a.loc)
	meals, err := a.rows(`SELECT DISTINCT m.id,m.title,m.created,e.user_id
		FROM events e JOIN users u ON u.id=e.user_id AND u.demo=0
		JOIN meals m ON e.end>m.created
		WHERE m.created BETWEEN ? AND ? AND e.hidden=0 AND e.end>e.start AND e.end BETWEEN ? AND ?
		AND NOT (u.presence='home' AND u.presence_at>=? AND u.presence_at<?)
		AND (m.by_id IS NULL OR m.by_id<>e.user_id OR m.created<e.start)
		AND NOT EXISTS (
			SELECT 1 FROM events next
			WHERE next.user_id=e.user_id AND next.hidden=0 AND next.id<>e.id
			AND next.start<=e.end+1800 AND next.end>e.end AND next.end>next.start
		)`, now.Add(-18*time.Hour).Unix(), now.Unix(),
		now.Add(-30*time.Minute).Unix(), now.Add(10*time.Minute).Unix(), midnight.Unix(), midnight.AddDate(0, 0, 1).Unix())
	if err != nil {
		return err
	}
	for _, meal := range meals {
		key := fmt.Sprintf("meal:%d:%d", meal["id"], meal["created"])
		a.notifyAt(meal["user_id"].(int64), key, "Obiad czeka", "Podgrzej: "+textValue(meal["title"]), now)
	}
	return nil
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
	if err := a.expiryNotifications(now); err != nil {
		log.Print("sprawdzanie terminów produktów: ", err)
	}
	if err := a.mealNotifications(now); err != nil {
		log.Print("sprawdzanie powrotów: ", err)
	}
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
