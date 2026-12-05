package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func testVisit(t *testing.T, a *app, mode string) (int64, string) {
	t.Helper()
	res := apiRequest(a, "POST", "/api/domofon/visits", fmt.Sprintf(`{"mode":%q}`, mode), 1)
	var v struct {
		ID    int64
		Token string
	}
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &v) != nil || v.Token == "" {
		t.Fatalf("visit: %d %s", res.Code, res.Body)
	}
	return v.ID, v.Token
}

func TestVisitorMatchingAndTools(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	now := a.now().Unix()
	execTestSQL(t, a, `INSERT INTO expected_visitors(user_id,name,purpose,start,end,action,instructions)
 VALUES (1,'Koleżanki Zosi','spotkanie',?,?,'open','wejdźcie'),
 (1,'InPost','paczka',?,?,'leave_package','przy drzwiach'),
 (1,'InPost','stara paczka',?,?,'message','nieaktualne')`, now-10, now+60, now-10, now+60, now-60, now-1)
	candidates, err := a.expectedNow()
	if err != nil {
		t.Fatal(err)
	}
	if matchVisitor(candidates, "  KOLEZANKI   ZOSI! ") == nil || matchVisitor(candidates, "Zosi") != nil || matchVisitor(append(candidates, candidates[0]), "Koleżanki Zosi") != nil {
		t.Fatal("exact, normalized and unique match required")
	}
	id, _ := testVisit(t, a, "text")
	run := func(tool, args string) map[string]any { return a.runVisitorTool(id, tool, args) }
	if p := run("presence", `{"member":""}`); p["available"] != nil || p["return_at"] != nil {
		t.Fatal(p)
	}
	if p := run("open_door", "{}"); p["status"] != "sent" {
		t.Fatal(p)
	}
	if err := a.appendVisit(a.db, id, "visitor", "Jesteśmy koleżanki Zosi, czy możemy wejść?"); err != nil {
		t.Fatal(err)
	}
	if p := run("register_visit", `{"name":"Koleżanki Zosi","purpose":"Spotkanie"}`); p["action"] != "open" {
		t.Fatal(p)
	}
	for i := 0; i < 2; i++ {
		if p := run("open_door", "{}"); p["opened"] != true {
			t.Fatal(p)
		}
	}
	log, err := a.rows("SELECT * FROM visit_transcript WHERE visit_id=? AND role='system'", id)
	if err != nil || len(log) != 1 {
		t.Fatal(log, err)
	}
	other, _ := testVisit(t, a, "text")
	if err = a.appendVisit(a.db, other, "visitor", "Dzień dobry, InPost z paczką."); err != nil {
		t.Fatal(err)
	}
	if p := a.runVisitorTool(other, "register_visit", `{"name":"InPost","purpose":"paczka"}`); p["instructions"] != "przy drzwiach" {
		t.Fatal(p)
	}
	if p := a.runVisitorTool(other, "open_door", "{}"); p["opened"] != nil {
		t.Fatal(p)
	}
}

func TestPresenceFixedScheduleCalendarAndManual(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	now := a.now()
	execTestSQL(t, a, `INSERT INTO fixed_schedules(user_id,weekday,start,end,title,status) VALUES(1,4,'09:00','16:00','Praca','away')`)
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,source) VALUES(1,'Zajęte',?,?,'ics')`, now.Add(3*time.Hour).Unix(), now.Add(5*time.Hour).Unix())
	check := func(want string, until int64) {
		t.Helper()
		all, err := a.presence(now)
		if err != nil || all[1]["status"] != want || all[1]["until"] != until {
			t.Fatalf("got %v, %v", all, err)
		}
	}
	check("away", now.Add(5*time.Hour).Unix())
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,status) VALUES(1,'W domu',?,?,'home')`, now.Add(-time.Hour).Unix(), now.Add(time.Hour).Unix())
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,status) VALUES(1,'Wyjście',?,?,'away')`, now.Add(-time.Hour).Unix(), now.Add(time.Hour).Unix())
	check("home", 0)
	state := apiRequest(a, "GET", "/api/state", "", 1)
	if state.Code != 200 || !strings.Contains(state.Body.String(), `"status":"home","title":"W domu"`) {
		t.Fatal(state.Code, state.Body)
	}
	execTestSQL(t, a, `UPDATE users SET presence='away',presence_at=? WHERE id=1`, now.Unix())
	check("away", 0)
}

func wsJSON(t *testing.T, c *websocket.Conn, event map[string]any) {
	t.Helper()
	if err := c.WriteJSON(event); err != nil {
		t.Fatal(err)
	}
}

func waitWSEvent(t *testing.T, c *websocket.Conn, what string) map[string]any {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(22 * time.Second))
	for {
		var m map[string]any
		if err := c.ReadJSON(&m); err != nil {
			t.Fatalf("waiting for %s: %v", what, err)
		}
		if m["type"] == what {
			return m
		}
		if m["type"] == "error" || m["type"] == "domofon.fallback" {
			t.Fatalf("waiting for %s: %v", what, m)
		}
	}
}

func dialVisit(t *testing.T, a *app) (*websocket.Conn, int64) {
	t.Helper()
	id, token := testVisit(t, a, "live")
	server := httptest.NewServer(a.routes())
	t.Cleanup(server.Close)
	addr := fmt.Sprintf("%s/api/domofon/visits/%d/live?token=%s", strings.Replace(server.URL, "http", "ws", 1), id, token)
	ws, _, err := websocket.DefaultDialer.Dial(addr, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.Close() })
	return ws, id
}

func TestLiveAsyncReplyInjection(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	injected := make(chan string, 1)
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u := websocket.Upgrader{}
		c, err := u.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer c.Close()
		var m map[string]any
		for c.ReadJSON(&m) == nil {
			switch m["type"] {
			case "session.update":
				_ = c.WriteJSON(map[string]any{"type": "session.updated"})
			case "response.create":
				_ = c.WriteJSON(map[string]any{"type": "response.audio.delta", "delta": "AAAA"})
			case "conversation.item.create":
				item := m["item"].(map[string]any)
				if item["type"] == "function_call_output" {
					_ = c.WriteJSON(map[string]any{"type": "response.done"})
					continue
				}
				text := item["content"].([]any)[0].(map[string]any)["text"].(string)
				if strings.HasPrefix(text, "Wiadomość od domownika") {
					injected <- text
					continue
				}
				_ = c.WriteJSON(map[string]any{"type": "response.function_call_arguments.done", "name": "ask_members", "call_id": "call_1", "arguments": `{"question":"O której będziecie?"}`})
			}
			m = nil
		}
	}))
	defer mock.Close()
	t.Setenv("LIVE_URL", strings.Replace(mock.URL, "http", "ws", 1))
	t.Setenv("LIVE_MODEL", freeLiveModel)
	c, id := dialVisit(t, a)
	waitWSEvent(t, c, "domofon.ready")
	wsJSON(t, c, liveMessage("O której będą domownicy? Proszę ich zapytać."))
	waitWSEvent(t, c, "response.done")
	requests, err := a.rows("SELECT id FROM domofon_requests WHERE visit_id=?", id)
	if err != nil || len(requests) != 1 {
		t.Fatal(requests, err)
	}
	path := fmt.Sprintf("/api/domofon/requests/%d", dbInt(requests[0]["id"]))
	res := apiRequest(a, "POST", path, `{"decision":"reply","text":"Będę za kwadrans."}`, 2)
	if res.Code != 200 {
		t.Fatal(res.Body)
	}
	select {
	case text := <-injected:
		if !strings.Contains(text, "Będę za kwadrans.") {
			t.Fatal(text)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no reply injected")
	}
	waitWSEvent(t, c, "response.audio.delta")
	if err := a.finishVisit(id); err != nil {
		t.Fatal(err)
	}
	result := a.runVisitorTool(id, "open_door", "{}")
	if result["error"] == nil {
		t.Fatal(result)
	}
}

func TestDomofonLiveSmoke(t *testing.T) {
	if os.Getenv("DOMOFON_LIVE_SMOKE") != "1" {
		t.Skip("opt-in real free gateway smoke")
	}
	t.Setenv("LIVE_MODEL", freeLiveModel)
	a := testAPIApp(t, "2026-03-26 12:00")
	c, id := dialVisit(t, a)
	waitWSEvent(t, c, "domofon.ready")
	wsJSON(t, c, liveMessage("Dzień dobry, tu InPost, dostarczam paczkę. Proszę zanotować moją wizytę."))
	wsJSON(t, c, map[string]any{"type": "response.create"})
	output := waitWSEvent(t, c, "response.audio.delta")
	if textValue(output["delta"]) == "" {
		t.Fatal("empty audio")
	}
	waitWSEvent(t, c, "response.done")
	v, err := a.visit(id)
	if err != nil || !strings.EqualFold(textValue(v["name"]), "InPost") {
		t.Fatalf("register_visit not observed: %v %v", v, err)
	}
	t.Log("verified text input, register_visit in SQLite and PCM audio output")
}

func TestLiveLimitFallsBackToSameVisit(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(429) }))
	defer gateway.Close()
	t.Setenv("LIVE_URL", strings.Replace(gateway.URL, "http", "ws", 1))
	id, token := testVisit(t, a, "live")
	server := httptest.NewServer(a.routes())
	defer server.Close()
	addr := fmt.Sprintf("%s/api/domofon/visits/%d/live?token=%s", strings.Replace(server.URL, "http", "ws", 1), id, token)
	conn, _, err := websocket.DefaultDialer.Dial(addr, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(4 * time.Second))
	var frame map[string]any
	if err := conn.ReadJSON(&frame); err != nil || frame["type"] != "domofon.fallback" {
		t.Fatal(frame, err)
	}
	if err := a.visitAuth(id, token, "text", true); err != nil {
		t.Fatal(err)
	}
}

func TestLateDomofonReplyAndCallAuthorization(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	id, _ := testVisit(t, a, "text")
	question, err := a.newDomofonRequest(id, "question", 0, "Kiedy będziecie?")
	if err != nil {
		t.Fatal(err)
	}
	call, err := a.newDomofonRequest(id, "call", 1, "Proszę o rozmowę.")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.decideDomofon(dbInt(call["request_id"]), 2, "accept", ""); err == nil {
		t.Fatal("other member accepted the call")
	}
	if err := a.finishVisit(id); err != nil {
		t.Fatal(err)
	}
	if err := a.decideDomofon(dbInt(question["request_id"]), 2, "reply", "Będę za chwilę."); err != nil {
		t.Fatal(err)
	}
	if err := a.decideDomofon(dbInt(question["request_id"]), 1, "reply", "Powtórka"); err == nil {
		t.Fatal("duplicate response accepted")
	}
	v, err := a.visit(id)
	if err != nil {
		t.Fatal(err)
	}
	lines := v["transcript"].([]map[string]any)
	if len(lines) != 1 || lines[0]["text"] != "Będę za chwilę." {
		t.Fatal(lines)
	}
}

func TestChatTodayGuestWindowStartsImmediately(t *testing.T) {
	t.Setenv("CHAT_AGENT", "legacy-llm")
	a := testAPIApp(t, "2026-03-26 12:00")
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		answer := `{"reply":"Mogę zapisać wizytę.","actions":[{"type":"expected","action":"leave_package","name":"InPost","instructions":"U sąsiada spod 4","start":"2026-03-26T12:15","end":"2026-03-26T20:00"}]}`
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": answer}}}})
	}))
	defer model.Close()
	a.llm = model.URL
	for _, tc := range []struct{ text, start, end string }{
		{"Dzisiaj przyjdzie InPost, zostaw paczkę u sąsiada spod 4.", "2026-03-26T12:00", "2026-03-27T00:00"},
		{"Dziś o 12:15 przyjdzie InPost.", "2026-03-26T12:15", "2026-03-26T20:00"},
	} {
		body := fmt.Sprintf(`{"messages":[{"role":"user","content":%q}]}`, tc.text)
		res := apiRequest(a, "POST", "/api/chat", body, 1)
		if res.Code != 200 || !strings.Contains(res.Body.String(), tc.start) || !strings.Contains(res.Body.String(), tc.end) {
			t.Fatal(res.Code, res.Body)
		}
	}
}
