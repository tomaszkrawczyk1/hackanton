package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHouseAgentPublishesToolOutputsOnly(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	t.Setenv("CHAT_AGENT", "hermes")
	t.Setenv("HERMES_API_KEY", "test-key")
	r := apiRequest(a, "POST", "/api/chat", `{"session_id":"abc","messages":[{"role":"user","content":"Cześć"}]}`, 1)
	if r.Code != 200 {
		t.Fatal(r.Code, r.Body)
	}
	var queued struct {
		ID int64 `json:"event_id"`
	}
	if err := json.Unmarshal(r.Body.Bytes(), &queued); err != nil || queued.ID == 0 {
		t.Fatal(err, r.Body)
	}
	if _, err := a.db.Exec("UPDATE house_events SET ready=0"); err != nil {
		t.Fatal(err)
	}
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Hermes-Session-Key") == "" || r.Header.Get("Idempotency-Key") == "" {
			t.Error("missing session or turn key")
		}
		for _, text := range []string{"Pierwsza", "Druga", "Pierwsza"} {
			if _, err := a.runHouseTool("answer", houseToolInput{EventID: queued.ID, Text: text}); err != nil {
				t.Error(err)
			}
		}
		w.Write([]byte(`{"choices":[{"message":{"content":"discarded ordinary text"}}]}`))
	}))
	defer model.Close()
	t.Setenv("HERMES_URL", model.URL)
	if err := a.agentTick(context.Background()); err != nil {
		t.Fatal(err)
	}
	history := apiRequest(a, "GET", "/api/chat/history?session_id=abc", "", 1)
	if history.Code != 200 || !strings.Contains(history.Body.String(), "Druga") || strings.Count(history.Body.String(), "Pierwsza") != 1 || strings.Contains(history.Body.String(), "discarded") {
		t.Fatal(history.Code, history.Body)
	}
	if _, err := a.runHouseTool("answer", houseToolInput{EventID: queued.ID, Text: "Po czasie"}); err == nil {
		t.Fatal("expired capability accepted")
	}
}
