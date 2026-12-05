package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"embed"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	_ "time/tzdata"

	webpush "github.com/SherClockHolmes/webpush-go"
	"golang.org/x/crypto/bcrypt"
)

//go:embed all:web/dist
var dist embed.FS

type app struct {
	db                  *sql.DB
	domofon             domofonHub
	camera              guardCamera
	cameraAnalysis      sync.WaitGroup
	cameraAnalyzing     atomic.Bool
	icsSyncLocks        [32]sync.Mutex
	loc                 *time.Location
	llm                 string
	llmKey              string
	now                 func() time.Time
	vapidPub, vapidPriv string
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func token(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func hash(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func newApp(dbPath string) (*app, error) {
	db, err := openDB(dbPath)
	if err != nil {
		return nil, err
	}
	loc, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		return nil, err
	}
	ready := false
	defer func() {
		if !ready {
			db.Close()
		}
	}()
	llmURL, llmKey := llmConfig()
	a := &app{db: db, loc: loc, llm: llmURL, llmKey: llmKey}
	a.now = func() time.Time { return time.Now().In(loc) }
	if a.setting("invite") == "" {
		if err := a.setSetting("invite", token(5)); err != nil {
			return nil, err
		}
	}
	if a.setting("vapid_priv") == "" {
		priv, pub, err := webpush.GenerateVAPIDKeys()
		if err != nil {
			return nil, err
		}
		if err := a.setSetting("vapid_pub", pub); err != nil {
			return nil, err
		}
		if err := a.setSetting("vapid_priv", priv); err != nil {
			return nil, err
		}
	}
	a.vapidPub, a.vapidPriv = a.setting("vapid_pub"), a.setting("vapid_priv")
	if _, err := a.feedSecret(); err != nil {
		return nil, err
	}
	ready = true
	return a, nil
}

func main() {
	path := env("DB", "domownik.db")
	os.MkdirAll(filepath.Dir(path), 0o700)
	a, err := newApp(path)
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go a.loop(ctx)
	go a.guardLoop(ctx)
	guardStopped := make(chan struct{})
	go func() { defer close(guardStopped); a.guardCameraLoop(ctx) }()
	go a.agentLoop(ctx)
	srv := &http.Server{Addr: env("ADDR", "127.0.0.1:8797"), Handler: a.routes(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 60 * time.Second}
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(c)
	}()
	log.Print("domownik na ", srv.Addr)
	if err := srv.ListenAndServe(); err != http.ErrServerClosed {
		log.Fatal(err)
	}
	stop()
	<-guardStopped
	a.db.Close()
}

// --- limity i sesje ---

type limiter struct {
	sync.Mutex
	hits map[string][]time.Time
}

func (l *limiter) ok(key string, max int, per time.Duration) bool {
	l.Lock()
	defer l.Unlock()
	now := time.Now()
	if len(l.hits) >= 5000 {
		for k, hits := range l.hits {
			if now.Sub(hits[len(hits)-1]) >= time.Hour {
				delete(l.hits, k)
			}
		}
		if _, exists := l.hits[key]; !exists && len(l.hits) >= 5000 {
			return false
		}
	}
	keep := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < per {
			keep = append(keep, t)
		}
	}
	if len(keep) >= max {
		l.hits[key] = keep
		return false
	}
	l.hits[key] = append(keep, now)
	return true
}

var limits = limiter{hits: map[string][]time.Time{}}

// forgive takes back the latest hit, so successful logins do not use up the limit.
func (l *limiter) forgive(key string) {
	l.Lock()
	defer l.Unlock()
	if n := len(l.hits[key]); n > 1 {
		l.hits[key] = l.hits[key][:n-1]
	} else {
		delete(l.hits, key)
	}
}

func authKey(r *http.Request) string { return "ip:" + r.Header.Get("Cf-Connecting-Ip") }

func authLimit(r *http.Request) error {
	if !limits.ok(authKey(r), 15, 10*time.Minute) || !limits.ok("auth", 200, 10*time.Minute) {
		return userErr{429, "Za dużo prób. Odczekaj 10 minut."}
	}
	return nil
}

const cookieName = "domownik"

func sessionCookie(t string, exp time.Time) *http.Cookie {
	return &http.Cookie{Name: cookieName, Value: t, Path: env("COOKIE_PATH", "/dom"), Expires: exp,
		HttpOnly: true, Secure: env("INSECURE", "") == "", SameSite: http.SameSiteLaxMode}
}

func createSession(tx *sql.Tx, r *http.Request, id int64) (*http.Cookie, error) {
	now := time.Now()
	t, exp := token(32), now.AddDate(0, 3, 0)
	previous := ""
	if cookies := r.CookiesNamed(cookieName); len(cookies) == 1 && len(cookies[0].Value) == 64 {
		previous = hash(cookies[0].Value)
	}
	if _, err := tx.Exec("DELETE FROM sessions WHERE token=? OR expires<=?", previous, now.Unix()); err != nil {
		return nil, err
	}
	if _, err := tx.Exec("INSERT INTO sessions VALUES(?,?,?)", hash(t), id, exp.Unix()); err != nil {
		return nil, err
	}
	return sessionCookie(t, exp), nil
}

type user struct {
	ID              int64
	Name, Diet      string
	Allergens       []string
	ICSURL, ICSErr  string
	ICSAt           int64
	Color, AllergyJ string
}

func (a *app) auth(r *http.Request) (*user, error) {
	if raw := r.Header.Get("Authorization"); raw != "" {
		return a.authMobile(bearer(r))
	}
	cookies := r.CookiesNamed(cookieName)
	if len(cookies) != 1 || len(cookies[0].Value) != 64 {
		return nil, userErr{401, "Zaloguj się."}
	}
	c := cookies[0]
	u := &user{}
	err := a.db.QueryRow(`SELECT u.id,u.name,u.color,u.diet,u.allergens,u.ics_url,u.ics_error,u.ics_at FROM sessions s JOIN users u ON u.id=s.user_id
		WHERE s.token=? AND s.expires>?`, hash(c.Value), time.Now().Unix()).Scan(&u.ID, &u.Name, &u.Color, &u.Diet, &u.AllergyJ, &u.ICSURL, &u.ICSErr, &u.ICSAt)
	if err == sql.ErrNoRows {
		return nil, userErr{401, "Zaloguj się."}
	}
	u.Allergens = list(u.AllergyJ)
	return u, err
}

func list(s string) []string {
	out := []string{}
	json.Unmarshal([]byte(s), &out)
	return out
}

// --- HTTP ---

type handler func(w http.ResponseWriter, r *http.Request, u *user) (any, error)

func reply(w http.ResponseWriter, v any, err error) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		u, ok := asUserErr(err)
		if !ok {
			log.Print("błąd: ", err)
			u = userErr{500, "Coś poszło nie tak po stronie serwera. Spróbuj ponownie."}
		}
		w.WriteHeader(u.code)
		v = map[string]string{"error": u.text}
	} else if v == nil {
		v = map[string]bool{"ok": true}
	}
	json.NewEncoder(w).Encode(v)
}

func decode(r *http.Request, v any) error {
	kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || kind != "application/json" {
		return userErr{415, "Oczekiwano danych JSON."}
	}
	const limit = 1 << 20
	data, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if len(data) > limit {
		return userErr{413, "Dane JSON są za duże."}
	}
	data = bytes.TrimSpace(data)
	if err != nil || len(data) == 0 || data[0] != '{' || json.Unmarshal(data, v) != nil {
		return bad("Nieprawidłowe dane.")
	}
	return nil
}

func pathID(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id
}

func (a *app) routes() http.Handler {
	m := http.NewServeMux()
	on := func(p string, h handler) {
		m.HandleFunc(p, func(w http.ResponseWriter, r *http.Request) {
			u, err := a.auth(r)
			if err != nil {
				reply(w, nil, err)
				return
			}
			v, err := h(w, r, u)
			reply(w, v, err)
		})
	}
	ai := func(p string, h handler) {
		on(p, func(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
			if !limits.ok("ai:"+strconv.FormatInt(u.ID, 10), 60, time.Hour) {
				return nil, userErr{429, "Limit zapytań do AI na tę godzinę wykorzystany."}
			}
			return h(w, r, u)
		})
	}
	m.HandleFunc("POST /api/join", func(w http.ResponseWriter, r *http.Request) { reply(w, nil, a.join(w, r)) })
	m.HandleFunc("POST /api/login", func(w http.ResponseWriter, r *http.Request) { reply(w, nil, a.signin(w, r)) })
	m.HandleFunc("GET /cal/{token}", a.feed)
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) { reply(w, nil, a.db.Ping()) })
	on("POST /api/logout", a.logout)
	a.domofonRoutes(m, on, ai)
	on("GET /api/state", a.state)
	on("PATCH /api/me", a.patchMe)
	on("POST /api/me/ics", a.uploadICS)
	on("PATCH /api/settings", a.patchSettings)
	ai("POST /api/receipt/scan", a.scan)
	on("POST /api/receipt", a.saveReceipt)
	on("POST /api/products", a.addProduct)
	on("PATCH /api/products/{id}", a.patchProduct)
	on("DELETE /api/products/{id}", a.deleteProduct)
	ai("POST /api/recipes", a.recipes)
	on("POST /api/dinner", a.dinner)
	on("POST /api/meals", a.addMeal)
	on("DELETE /api/meals/{id}", a.del("meals"))
	on("GET /api/events", a.listEvents)
	on("POST /api/events", a.addEvent)
	on("DELETE /api/events/{id}", a.deleteEvent)
	ai("POST /api/chat", a.householdChat)
	on("GET /api/chat/history", a.householdHistory)
	m.HandleFunc("POST /internal/agent/mcp", a.houseMCP)
	ai("POST /api/shopping/suggest", a.suggest)
	on("POST /api/shopping", a.addShopping)
	on("PATCH /api/shopping/{id}", a.patchShopping)
	on("DELETE /api/shopping/{id}", a.del("shopping"))
	on("POST /api/shopping/{id}/fridge", a.shoppingToFridge)
	on("POST /api/push", a.addPush)
	on("POST /api/notifs/read", a.readNotifs)
	on("POST /api/demo", a.loadDemo)
	on("DELETE /api/demo", a.dropDemo)
	on("GET /api/guard/camera", a.readCameraSettings)
	on("PUT /api/guard/camera", a.setCameraSettings)
	on("POST /api/guard/camera/frame", a.cameraFrame)
	on("GET /api/guard/incidents", a.getGuardIncidents)
	on("POST /api/guard/incidents/{id}/confirm", a.confirmCameraIncident)
	m.HandleFunc("GET /api/guard/incidents/{id}/clip", a.guardClip)
	on("POST /api/guard/presence", a.guardGPS)
	m.HandleFunc("POST /internal/guard/presence", a.guardRouter)
	on("PATCH /api/guard", a.patchGuard)
	on("POST /api/guard/door", a.guardDoor)
	on("POST /api/guard/wifi", a.guardWifi)
	on("POST /api/guard/devices", a.addGuardDevice)
	on("DELETE /api/guard/devices/{id}", a.deleteGuardDevice)
	on("POST /api/guard/dismiss", a.guardDismiss)
	on("POST /api/guard/reset", a.guardReset)
	web, _ := fs.Sub(dist, "web/dist")
	files := http.FileServerFS(web)
	m.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'")
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
	csrf := http.NewCrossOriginProtection()
	csrf.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reply(w, nil, userErr{403, "Żądanie pochodzi z obcej strony."})
	}))
	protected := csrf.Handler(m)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if origin := r.Header.Get("Origin"); origin != "" {
				u, err := url.Parse(origin)
				if err != nil || u.Host != r.Host || (u.Scheme != "https" && !(env("INSECURE", "") != "" && u.Scheme == "http")) {
					reply(w, nil, userErr{403, "Żądanie pochodzi z obcej strony."})
					return
				}
			}
		}
		protected.ServeHTTP(w, r)
	})
}

func (a *app) join(w http.ResponseWriter, r *http.Request) error {
	if err := authLimit(r); err != nil {
		return err
	}
	var in struct{ Name, Password, Code string }
	if err := decode(r, &in); err != nil {
		return err
	}
	in.Name = strings.TrimSpace(in.Name)
	var invite string
	if err := a.db.QueryRow("SELECT value FROM settings WHERE key='invite'").Scan(&invite); err != nil {
		return err
	}
	if invite == "" || strings.ToLower(strings.TrimSpace(in.Code)) != invite {
		return userErr{403, "Zły kod domu. Poproś domownika o aktualny."}
	}
	if n := len([]rune(in.Name)); n < 2 || n > 30 {
		return bad("Imię powinno mieć od 2 do 30 znaków.")
	}
	if len(in.Password) < 8 || len(in.Password) > 72 {
		return bad("Hasło powinno mieć od 8 do 72 znaków.")
	}
	p, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec("INSERT INTO users(name,pass,color) VALUES(?,?,(SELECT CASE count(*)%6 WHEN 0 THEN '#d8402b' WHEN 1 THEN '#1f6fb2' WHEN 2 THEN '#2f8f5b' WHEN 3 THEN '#e0a100' WHEN 4 THEN '#8a4fb0' ELSE '#d4608a' END FROM users)) ON CONFLICT(name) DO NOTHING", in.Name, string(p))
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return bad("Ktoś w domu ma już takie imię. Dopisz np. pierwszą literę nazwiska.")
	}
	id, err := res.LastInsertId()
	if err != nil {
		return err
	}
	c, err := createSession(tx, r, id)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	limits.forgive(authKey(r))
	http.SetCookie(w, c)
	return nil
}

func (a *app) loginCredentials(r *http.Request) (int64, error) {
	if err := authLimit(r); err != nil {
		return 0, err
	}
	var in struct{ Name, Password string }
	if err := decode(r, &in); err != nil {
		return 0, err
	}
	var id int64
	var p string
	err := a.db.QueryRow("SELECT id,pass FROM users WHERE demo=0 AND name=?", strings.TrimSpace(in.Name)).Scan(&id, &p)
	if err != nil && err != sql.ErrNoRows {
		return 0, err
	}
	if err == sql.ErrNoRows || len(in.Password) > 72 || bcrypt.CompareHashAndPassword([]byte(p), []byte(in.Password)) != nil {
		return 0, userErr{403, "Złe imię lub hasło."}
	}
	return id, nil
}

func (a *app) signin(w http.ResponseWriter, r *http.Request) error {
	id, err := a.loginCredentials(r)
	if err != nil {
		return err
	}
	return a.signinSession(w, r, id)
}

func (a *app) signinSession(w http.ResponseWriter, r *http.Request, id int64) error {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	c, err := createSession(tx, r, id)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	limits.forgive(authKey(r))
	http.SetCookie(w, c)
	return nil
}

func (a *app) logout(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	if bearer(r) != "" {
		return a.logoutMobile(w, r, u)
	}
	c, _ := r.Cookie(cookieName)
	_, err := a.db.Exec("DELETE FROM sessions WHERE token=? OR expires<=?", hash(c.Value), time.Now().Unix())
	if err != nil {
		return nil, err
	}
	expired := sessionCookie("", time.Unix(1, 0))
	expired.MaxAge = -1
	http.SetCookie(w, expired)
	return nil, err
}

// del kasuje wspólny wpis (danie, pozycję listy zakupów).
func (a *app) del(table string) handler {
	return func(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
		_, err := a.db.Exec("DELETE FROM "+table+" WHERE id=?", pathID(r))
		return nil, err
	}
}

// Link do kalendarza jest tajny: token = "<id>-<losowy klucz>".
func (a *app) feedSecret() (string, error) {
	k := a.setting("feed_key")
	if k != "" {
		return k, nil
	}
	if _, err := a.db.Exec("INSERT INTO settings VALUES('feed_key',?) ON CONFLICT(key) DO NOTHING", token(32)); err != nil {
		return "", err
	}
	err := a.db.QueryRow("SELECT value FROM settings WHERE key='feed_key'").Scan(&k)
	return k, err
}

func (a *app) feedToken(id int64) (string, error) {
	k, err := a.feedSecret()
	if err != nil {
		return "", err
	}
	s := strconv.FormatInt(id, 10)
	return s + "-" + hash(k + ":" + s)[:40], nil
}

func (a *app) feed(w http.ResponseWriter, r *http.Request) {
	t := strings.TrimSuffix(r.PathValue("token"), ".ics")
	id, _ := strconv.ParseInt(strings.Split(t, "-")[0], 10, 64)
	var n int
	a.db.QueryRow("SELECT count(*) FROM users WHERE id=?", id).Scan(&n)
	if n == 0 {
		http.NotFound(w, r)
		return
	}
	expected, err := a.feedToken(id)
	if err != nil || subtle.ConstantTimeCompare([]byte(t), []byte(expected)) != 1 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	if err := a.writeFeed(w, id); err != nil {
		log.Print("feed: ", err)
	}
}
