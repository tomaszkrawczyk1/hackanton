package main

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func waitCalendarBatch(t *testing.T, a *app) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, running := activeCalendarBatches.Load(a); !running {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("synchronizacja nie zakończyła się")
}

func TestExpiryNotifications(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 07:59")
	now := a.now()
	a.now = func() time.Time { return now }
	execTestSQL(t, a, `INSERT INTO products(name,category,expiry,opened,owner_id,status) VALUES
		('kurczak','mieso','2026-04-04','2026-03-25',NULL,'active'),
		('mleko','nabial','2026-03-27','',NULL,'active'),
		('jaja','jajka','2026-03-24','',1,'active'),
		('serek','sery','2026-03-26','',2,'active'),
		('woda','napoje','','',NULL,'active'),
		('śmietana','nabial','2026-03-26','',NULL,'used'),
		('pomidor','warzywa','2026-03-28','',NULL,'active')`)
	a.tick()
	waitCalendarBatch(t, a)
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM notifs").Scan(&count); err != nil || count != 0 {
		t.Fatalf("przed 8:00: %d, %v", count, err)
	}

	now = now.Add(time.Minute)
	for range 2 {
		a.tick()
		waitCalendarBatch(t, a)
	}
	rows, err := a.rows("SELECT user_id,body,created FROM notifs ORDER BY user_id")
	if err != nil || len(rows) != 2 {
		t.Fatalf("po 8:00: %v, %v", rows, err)
	}
	want := []string{
		"Po terminie: jaja. Dziś: kurczak. Jutro: mleko. Zużyj albo wyrzuć.",
		"Dziś: kurczak, serek. Jutro: mleko. Zużyj albo wyrzuć.",
	}
	for i, row := range rows {
		if row["body"] != want[i] || row["user_id"] != int64(i+1) || row["created"] != now.Unix() {
			t.Errorf("powiadomienie %d: %v", i, row)
		}
	}
	now = now.AddDate(0, 0, 1)
	a.tick()
	waitCalendarBatch(t, a)
	if err := a.db.QueryRow("SELECT count(*) FROM notifs").Scan(&count); err != nil || count != 4 {
		t.Fatalf("następnego dnia: %d, %v", count, err)
	}
}

func TestMealNotificationsWaitForLastEvent(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 17:00")
	now := a.now()
	a.now = func() time.Time { return now }
	base := now.Unix()
	execTestSQL(t, a, "INSERT INTO meals(title,created,by_id) VALUES('Zupa',?,1),('Stare danie',?,1)", base-3600, base-19*3600)
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,hidden) VALUES
		(1,'gotowanie w trakcie',?,?,0),(2,'pierwsze',?,?,0),(2,'ostatnie',?,?,0),
		(2,'ukryte',?,?,1),(3,'demo',?,?,0)`,
		base-7200, base, base-5400, base, base+1200, base+2700,
		base+2800, base+3600, base-5400, base)
	a.tick()
	waitCalendarBatch(t, a)
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM notifs").Scan(&count); err != nil || count != 0 {
		t.Fatalf("przed końcem ostatniego zdarzenia: %d, %v", count, err)
	}
	now = now.Add(35 * time.Minute)
	for range 2 {
		a.tick()
		waitCalendarBatch(t, a)
	}
	rows, err := a.rows("SELECT user_id,title,body FROM notifs")
	if err != nil || len(rows) != 1 || rows[0]["user_id"] != int64(2) ||
		rows[0]["title"] != "Obiad czeka" || rows[0]["body"] != "Podgrzej: Zupa" {
		t.Fatalf("powiadomienie o obiedzie: %v, %v", rows, err)
	}
}

func TestNotifyConcurrentDeduplication(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 17:00")
	a.db.SetMaxOpenConns(4)
	var group sync.WaitGroup
	for range 12 {
		group.Go(func() { a.notify(1, "key", "Tytuł", "Treść") })
	}
	group.Wait()
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM notifs").Scan(&count); err != nil || count != 1 {
		t.Fatalf("powtórzenia: %d, %v", count, err)
	}
}

func TestTickSchedulesCalendars(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 07:00")
	now := a.now()
	a.now = func() time.Time { return now }
	execTestSQL(t, a, "UPDATE users SET ics_url='https://127.0.0.1/secret' WHERE id IN (1,3)")
	initial := now.Unix()
	for _, advance := range []time.Duration{0, 29 * time.Minute, time.Minute} {
		now = now.Add(advance)
		a.tick()
		waitCalendarBatch(t, a)
		want := initial
		if now.Unix() >= initial+1800 {
			want = now.Unix()
		}
		rows, err := a.rows("SELECT id,ics_at FROM users ORDER BY id")
		if err != nil || len(rows) != 3 || rows[0]["ics_at"] != want ||
			rows[1]["ics_at"] != int64(0) || rows[2]["ics_at"] != int64(0) {
			t.Fatalf("stan synchronizacji o %s: %v, %v", now, rows, err)
		}
	}
}

type pushTestTransport func(*http.Request) (*http.Response, error)

func (f pushTestTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestPushPrunesExpiredSubscriptions(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 17:00")
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	a.vapidPriv, a.vapidPub = priv, pub
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	for path, id := range map[string]int{"/gone": 1, "/missing": 1, "/ok": 1, "/other-user": 2} {
		sub := webpush.Subscription{Endpoint: "https://push.example" + path, Keys: webpush.Keys{
			Auth:   base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
			P256dh: base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		}}
		data, err := json.Marshal(sub)
		if err != nil {
			t.Fatal(err)
		}
		execTestSQL(t, a, "INSERT INTO push VALUES(?,?,?)", sub.Endpoint, id, string(data))
	}
	var calls int
	client := &http.Client{Transport: pushTestTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		auth := strings.TrimPrefix(req.Header.Get("Authorization"), "vapid t=")
		parts := strings.Split(auth, ".")
		if len(parts) != 3 {
			t.Fatalf("podpis VAPID: %q", auth)
		}
		data, err := base64.RawURLEncoding.DecodeString(parts[1])
		if err != nil || !strings.Contains(string(data), `"sub":"https://dashboard.zxcvbnms.dev/dom/"`) {
			t.Fatalf("VAPID subject: %s (%v)", data, err)
		}
		status := map[string]int{"/gone": 410, "/missing": 404, "/ok": 201}[req.URL.Path]
		if status == 0 || req.Method != http.MethodPost {
			t.Fatalf("nieoczekiwane żądanie: %s %s", req.Method, req.URL.Path)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	a.pushNotification(1, "Tytuł", "Treść", client)
	rows, err := a.rows("SELECT endpoint FROM push ORDER BY user_id")
	if err != nil || calls != 3 || len(rows) != 2 ||
		rows[0]["endpoint"] != "https://push.example/ok" || rows[1]["endpoint"] != "https://push.example/other-user" {
		t.Fatalf("subskrypcje po %d żądaniach: %v, %v", calls, rows, err)
	}
}

func TestLoopRecoversFromInitialPanic(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 17:00")
	called := false
	a.now = func() time.Time {
		called = true
		panic("awaria")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	a.loop(ctx)
	if !called {
		t.Fatal("nie uruchomiono pierwszego tick")
	}
}

func TestMealNotificationsUseOverlappingReturnAndManualPresence(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 23:55")
	now := a.now()
	base := now.Unix()
	execTestSQL(t, a, "INSERT INTO meals(title,created,by_id) VALUES('Zupa',?,3)", base-3600)
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end) VALUES
		(1,'krótkie',?,?),(1,'przez północ',?,?),(2,'powrót',?,?)`,
		base-3600, base, base-600, base+1800, base-3600, base)
	execTestSQL(t, a, "UPDATE users SET presence='home',presence_at=? WHERE id=2", base-600)
	if err := a.mealNotifications(now); err != nil {
		t.Fatal(err)
	}
	rows, err := a.rows("SELECT user_id FROM notifs")
	if err != nil || len(rows) != 0 {
		t.Fatalf("za wcześnie: %v %v", rows, err)
	}
	for range 2 {
		if err := a.mealNotifications(now.Add(20 * time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	rows, err = a.rows("SELECT user_id FROM notifs ORDER BY user_id")
	if err != nil || len(rows) != 2 || rows[0]["user_id"] != int64(1) || rows[1]["user_id"] != int64(2) {
		t.Fatalf("po północy: %v %v", rows, err)
	}
}

func TestPushRejectsPrivateEndpointsAndRedirects(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	body := func(endpoint string) string {
		j, err := json.Marshal(webpush.Subscription{Endpoint: endpoint, Keys: webpush.Keys{
			Auth:   base64.RawURLEncoding.EncodeToString(make([]byte, 16)),
			P256dh: base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		}})
		if err != nil {
			t.Fatal(err)
		}
		return string(j)
	}
	for _, endpoint := range []string{"https://[::ffff:127.0.0.1]/", "https://198.18.0.1/", "https://push.example:444/"} {
		if w := apiRequest(a, "POST", "/api/push", body(endpoint), 1); w.Code != 400 {
			t.Fatalf("%s: %d %s", endpoint, w.Code, w.Body)
		}
	}
	if w := apiRequest(a, "POST", "/api/push", body("https://push.example/test"), 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	if err := pushClient().CheckRedirect(nil, nil); err != http.ErrUseLastResponse {
		t.Fatal(err)
	}
}
