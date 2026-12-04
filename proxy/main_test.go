package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testProxy(t *testing.T, upstream string) proxy {
	t.Helper()
	q, err := openQuota(filepath.Join(t.TempDir(), "quota.json"))
	if err != nil {
		t.Fatal(err)
	}
	return proxy{tokenHash: sha256.Sum256([]byte("test")), upstream: upstream, client: http.DefaultClient, quota: q}
}

func TestRoutingAndAuth(t *testing.T) {
	p := testProxy(t, "")
	for _, tt := range []struct {
		method, path, auth string
		want               int
	}{
		{"POST", completionPath, "", 401},
		{"POST", completionPath, "Bearer wrong", 401},
		{"POST", "/v1/models", "Bearer test", 404},
		{"POST", completionPath + "/", "Bearer test", 404},
		{"GET", completionPath, "Bearer test", 405},
	} {
		r := httptest.NewRequest(tt.method, tt.path, nil)
		r.Header.Set("Authorization", tt.auth)
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != tt.want {
			t.Errorf("%s %s: got %d, want %d", tt.method, tt.path, w.Code, tt.want)
		}
	}
}

func TestUpstream(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("forwarded client credentials")
		}
		var payload struct {
			Model     string
			Stream    bool
			MaxTokens int `json:"max_tokens"`
			Messages  []json.RawMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if payload.Model != model || payload.Stream || payload.MaxTokens != 4000 || len(payload.Messages) != 1 {
			t.Errorf("unexpected payload: %+v", payload)
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"ok":true}`)
	}))
	defer upstream.Close()
	p := testProxy(t, upstream.URL)
	r := httptest.NewRequest("POST", completionPath, strings.NewReader(
		`{"model":"other","MODEL":"other","stream":true,"Stream":true,"max_tokens":4500,"messages":[{"role":"user","content":"hi"}]}`))
	r.Header.Set("Authorization", "Bearer test")
	r.Header.Set("Cookie", "session=example")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 200 || w.Body.String() != `{"ok":true}` {
		t.Fatalf("got %d %s", w.Code, w.Body)
	}
}

func TestBodyLimit(t *testing.T) {
	p := testProxy(t, "")
	r := httptest.NewRequest("POST", completionPath, strings.NewReader(strings.Repeat("x", maxBody+1)))
	r.Header.Set("Authorization", "Bearer test")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 413 {
		t.Fatalf("got %d, want 413", w.Code)
	}
}

func TestDailyQuota(t *testing.T) {
	p := testProxy(t, "")
	now := time.Date(2026, 12, 4, 22, 59, 59, 0, time.UTC)
	p.quota.now = func() time.Time { return now }
	for i := 0; i < dailyLimit; i++ {
		checkQuota(t, p.quota, fmt.Sprintf("192.0.2.%d", i), "")
	}
	reloaded, err := openQuota(p.quota.path)
	if err != nil {
		t.Fatal(err)
	}
	reloaded.now = p.quota.now
	p.quota = reloaded
	r := httptest.NewRequest("POST", completionPath, strings.NewReader("{}"))
	r.Header.Set("Authorization", "Bearer test")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 429 || strings.TrimSpace(w.Body.String()) != `{"error":{"message":"daily limit reached"}}` {
		t.Fatalf("got %d %s", w.Code, w.Body)
	}
	now = now.Add(time.Second)
	checkQuota(t, p.quota, "192.0.2.1", "")
}

func TestIPQuota(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
	}))
	defer upstream.Close()
	p := testProxy(t, upstream.URL)
	now := time.Date(2026, 12, 4, 22, 55, 0, 0, time.UTC)
	p.quota.now = func() time.Time { return now }
	request := func(ip string, status int) {
		t.Helper()
		r := httptest.NewRequest("POST", completionPath, strings.NewReader("{}"))
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("Cf-Connecting-Ip", ip)
		r.Header.Set("Authorization", "Bearer test")
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("got %d %s, want %d", w.Code, w.Body, status)
		}
	}
	for i := 0; i < hourlyIPLimit; i++ {
		request("192.0.2.1", 200)
	}
	request("192.0.2.1", 429)
	request("192.0.2.2", 200)
	now = now.Add(5 * time.Minute)
	request("192.0.2.1", 429)
	now = now.Add(55 * time.Minute)
	request("192.0.2.1", 200)
}

func checkQuota(t *testing.T, q *quota, ip, want string) {
	t.Helper()
	got, err := q.take(ip)
	if got != want || err != nil {
		t.Fatalf("take(%s) = %q, %v; want %q", ip, got, err, want)
	}
}
