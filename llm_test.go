package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestLLMConfig(t *testing.T) {
	t.Setenv("LLM_URL", "")
	t.Setenv("LLM_KEY", "explicit-key")
	if url, key := llmConfig(); url != "https://dashboard.zxcvbnms.dev/llm/v1" || key != publicLLMKey {
		t.Fatal("nieprawidłowa konfiguracja publicznego proxy")
	}

	t.Setenv("LLM_URL", "http://127.0.0.1:8484/v1")
	if url, key := llmConfig(); url != "http://127.0.0.1:8484/v1" || key != "explicit-key" {
		t.Fatal("nieprawidłowa konfiguracja jawnego proxy")
	}

	t.Setenv("LLM_KEY", "")
	if _, key := llmConfig(); key != "" {
		t.Fatal("jawne proxy bez klucza odziedziczyło klucz publiczny")
	}
}

func TestLLMProxyAuthorization(t *testing.T) {
	for _, test := range []struct {
		name, key, want string
	}{
		{"bearer", "test-token", "Bearer test-token"},
		{"bez klucza", "", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" {
					t.Errorf("nieprawidłowe żądanie: %s %s", r.Method, r.URL.Path)
				}
				auth := r.Header.Values("Authorization")
				if test.want == "" && len(auth) != 0 || test.want != "" && (len(auth) != 1 || auth[0] != test.want) {
					t.Error("nieprawidłowy nagłówek Authorization")
				}
				fmt.Fprint(w, `{"choices":[{"message":{"content":"{\"reply\":\"OK\"}"}}]}`)
			}))
			defer server.Close()
			a := &app{llm: server.URL + "/v1/", llmKey: test.key}
			var out struct{ Reply string }
			if err := a.ask(t.Context(), "none", &out); err != nil || out.Reply != "OK" {
				t.Fatalf("odpowiedź: %+v, błąd: %v", out, err)
			}
		})
	}
}

func TestLLMProxyRateLimitInReceiptAPI(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer server.Close()

	a := testAPIApp(t, "2026-03-26 12:00")
	a.llm = server.URL + "/v1"
	r := httptest.NewRequest(http.MethodPost, "/api/receipt/scan", strings.NewReader("obraz testowy"))
	r.Header.Set("Content-Type", "image/jpeg")
	r.AddCookie(&http.Cookie{Name: cookieName, Value: fmt.Sprintf("%064d", 1)})
	w := httptest.NewRecorder()
	a.routes().ServeHTTP(w, r)
	if w.Code != http.StatusTooManyRequests || !strings.Contains(w.Body.String(), "Publiczny limit AI na dziś się wyczerpał.") {
		t.Fatalf("odpowiedź: %d %s", w.Code, w.Body)
	}
	if calls.Load() != 1 {
		t.Fatalf("liczba wywołań proxy po 429: %d", calls.Load())
	}
}
