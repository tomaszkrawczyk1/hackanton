package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"
)

type houseTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Schema      map[string]any `json:"inputSchema"`
}

func householdTool(name, desc string, fields map[string]string, required ...string) houseTool {
	props := map[string]any{}
	for key, typ := range fields {
		props[key] = map[string]any{"type": typ}
	}
	return houseTool{name, desc, map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}}
}

var houseTools = []houseTool{
	householdTool("answer", "Publikuje jedną odpowiedź w wątku zdarzenia. Wywołaj 0, 1 lub kilka razy.", map[string]string{"event_id": "integer", "text": "string"}, "event_id", "text"),
	householdTool("list_calendar", "Czyta najbliższy tydzień kalendarza; cudze wpisy ICS są ukrywane.", map[string]string{"event_id": "integer"}, "event_id"),
	householdTool("list_domofon_questions", "Czyta pytania gości dostępne dla obecnego rozmówcy.", map[string]string{"event_id": "integer"}, "event_id"),
	householdTool("put_expected_visitor", "Dodaje oczekiwanego gościa. Akcje message lub leave_package; wpuszczenie zatwierdza domownik w aplikacji.", map[string]string{"event_id": "integer", "name": "string", "purpose": "string", "start": "string", "end": "string", "action": "string", "instructions": "string"}, "event_id", "name", "start", "end", "action", "instructions"),
	householdTool("put_fixed_schedule", "Dodaje slot tygodnia, weekday 1–7 od poniedziałku, HH:MM, home/away.", map[string]string{"event_id": "integer", "weekday": "integer", "title": "string", "start": "string", "end": "string", "status": "string"}, "event_id", "weekday", "title", "start", "end", "status"),
	householdTool("put_presence", "Dodaje jednorazową obecność home lub away. Daty w lokalnym ISO.", map[string]string{"event_id": "integer", "title": "string", "start": "string", "end": "string", "status": "string"}, "event_id", "title", "start", "end", "status"),
	householdTool("reply_domofon", "Przekazuje odpowiedź gościowi po poleceniu domownika.", map[string]string{"event_id": "integer", "request_id": "integer", "text": "string"}, "event_id", "request_id", "text"),
	householdTool("request_door_open", "Wysyła prośbę o zatwierdzenie otwarcia w aplikacji domownika. Nie uruchamia przekaźnika.", map[string]string{"event_id": "integer", "visit_id": "integer"}, "event_id", "visit_id"),
}

type houseToolInput struct {
	EventID                                                              int64 `json:"event_id"`
	RequestID                                                            int64 `json:"request_id"`
	VisitID                                                              int64 `json:"visit_id"`
	Weekday                                                              int
	Text, Name, Purpose, Start, End, Title, Status, Action, Instructions string
}

func (a *app) houseMCP(w http.ResponseWriter, r *http.Request) {
	if !agentSecret(bearer(r), env("HOUSE_MCP_TOKEN", "")) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var req struct {
		ID     json.RawMessage
		Method string
		Params struct {
			Protocol  string `json:"protocolVersion"`
			Name      string
			Arguments houseToolInput
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", 400)
		return
	}
	if len(req.ID) == 0 {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	out := map[string]any{"jsonrpc": "2.0", "id": req.ID}
	switch req.Method {
	case "initialize":
		protocol := req.Params.Protocol
		if protocol != "2025-11-25" && protocol != "2025-06-18" {
			protocol = "2025-03-26"
		}
		out["result"] = map[string]any{"protocolVersion": protocol, "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]string{"name": "domownik", "version": "1"}}
	case "ping":
		out["result"] = map[string]any{}
	case "tools/list":
		out["result"] = map[string]any{"tools": houseTools}
	case "tools/call":
		result, err := a.runHouseTool(req.Params.Name, req.Params.Arguments)
		failed := err != nil
		if failed {
			var inputErr userErr
			if errors.As(err, &inputErr) {
				result = inputErr.Error()
			} else {
				result = "Narzędzie domu jest chwilowo niedostępne."
			}
		}
		data, _ := json.Marshal(result)
		out["result"] = map[string]any{"content": []map[string]string{{"type": "text", "text": string(data)}}, "isError": failed}
	default:
		out["error"] = map[string]any{"code": -32601, "message": "Method not found"}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}

func (a *app) runHouseTool(name string, in houseToolInput) (any, error) {
	var e houseEvent
	err := a.db.QueryRow("SELECT id,type,COALESCE(actor_id,0),session_id FROM house_events WHERE id=? AND state='running' AND lease>?", in.EventID, time.Now().Unix()).
		Scan(&e.ID, &e.Type, &e.Actor, &e.Session)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, bad("Zdarzenie wygasło.")
	}
	if err != nil {
		return nil, err
	}
	if name == "answer" {
		return a.publishHouseAnswer(e, in.Text)
	}
	if e.Type != "chat.message" || e.Actor == 0 {
		return nil, bad("To narzędzie wymaga wiadomości zalogowanego domownika.")
	}
	switch name {
	case "list_calendar":
		return a.rows(`SELECT e.id,e.user_id,u.name,CASE WHEN e.source='ics' AND e.user_id<>? THEN 'Zajęte' ELSE e.title END title,
 e.start,e.end,e.status FROM events e JOIN users u ON u.id=e.user_id WHERE e.hidden=0 AND e.end>? AND e.start<? ORDER BY e.start LIMIT 40`, e.Actor, a.now().Unix(), a.now().AddDate(0, 0, 7).Unix())
	case "list_domofon_questions":
		return a.rows("SELECT id,visit_id,text FROM domofon_requests WHERE kind='question' AND decision='' AND (member_id IS NULL OR member_id=?) ORDER BY id DESC LIMIT 10", e.Actor)
	case "reply_domofon":
		err := a.decideDomofon(in.RequestID, e.Actor, "reply", in.Text)
		return map[string]bool{"ok": err == nil}, err
	case "request_door_open":
		return a.newDomofonRequest(in.VisitID, "open", e.Actor, "Czy zatwierdzasz otwarcie drzwi dla tego gościa?")
	case "put_expected_visitor", "put_fixed_schedule", "put_presence":
		return a.houseWrite(e, name, in)
	default:
		return nil, bad("Nieznane narzędzie.")
	}
}

func (a *app) publishHouseAnswer(e houseEvent, raw string) (any, error) {
	text := clip(raw, 1000)
	if text == "" {
		return nil, bad("Podaj treść odpowiedzi.")
	}
	if e.Type != "chat.message" && e.Type != "guard.alarm" {
		return nil, bad("To zdarzenie nie ma wątku odpowiedzi.")
	}
	targets := []map[string]any{{"id": e.Actor}}
	if e.Type == "guard.alarm" {
		var err error
		targets, err = a.rows("SELECT id FROM users")
		if err != nil {
			return nil, err
		}
		e.Session = "guard"
	}
	for _, target := range targets {
		actor := dbInt(target["id"])
		now := a.now().Unix()
		res, err := a.db.Exec("INSERT OR IGNORE INTO house_messages(event_id,actor_id,session_id,role,content,created,dedupe) VALUES(?,?,?,'assistant',?,?,?)",
			e.ID, actor, e.Session, text, now, hash(fmt.Sprintf("%d:%s", actor, text)))
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			continue
		}
		id, err := res.LastInsertId()
		if err != nil {
			return nil, err
		}
		a.domofon.broadcast(map[string]any{"type": "agent.answer", "session_id": e.Session, "event_id": e.ID,
			"message": map[string]any{"id": id, "event_id": e.ID, "role": "assistant", "content": text, "created": now}}, actor)
	}
	return map[string]bool{"ok": true}, nil
}

func (a *app) houseWrite(e houseEvent, name string, in houseToolInput) (any, error) {
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	data, _ := json.Marshal(in)
	res, err := tx.Exec("INSERT OR IGNORE INTO house_tool_effects(event_id,key) VALUES(?,?)", e.ID, name+":"+hash(string(data)))
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return map[string]bool{"ok": true}, nil
	}
	switch name {
	case "put_expected_visitor":
		if in.Action == "open" {
			return nil, bad("Oczekiwane otwarcie należy zatwierdzić w aplikacji.")
		}
		start, end, err := a.validateExpected(expectedInput{in.Name, in.Purpose, a.agentLocalTime(in.Start), a.agentLocalTime(in.End), in.Action, in.Instructions})
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec("INSERT INTO expected_visitors(user_id,name,purpose,start,end,action,instructions) VALUES(?,?,?,?,?,?,?)", e.Actor, clip(in.Name, 100), clip(in.Purpose, 300), start, end, in.Action, clip(in.Instructions, 500))
		if err != nil {
			return nil, err
		}
	case "put_fixed_schedule":
		if !validSchedule(scheduleInput{in.Weekday, in.Start, in.End, in.Title, in.Status}) {
			return nil, bad("Niepoprawny slot tygodnia.")
		}
		_, err = tx.Exec("INSERT INTO fixed_schedules(user_id,weekday,start,end,title,status) VALUES(?,?,?,?,?,?)", e.Actor, in.Weekday, in.Start, in.End, clip(in.Title, 100), in.Status)
		if err != nil {
			return nil, err
		}
	case "put_presence":
		start, end, ok := a.eventTimes(a.agentLocalTime(in.Start), a.agentLocalTime(in.End))
		if !ok || (in.Status != "home" && in.Status != "away") || clip(in.Title, 100) == "" {
			return nil, bad("Niepoprawny wpis obecności.")
		}
		_, err = tx.Exec("INSERT INTO events(user_id,title,start,end,status) VALUES(?,?,?,?,?)", e.Actor, clip(in.Title, 100), start.Unix(), end.Unix(), in.Status)
		if err != nil {
			return nil, err
		}
	}
	return map[string]bool{"ok": true}, tx.Commit()
}

func (a *app) agentLocalTime(value string) string {
	const localMinute = "2006-01-02T15:04"
	if t, err := time.Parse(time.RFC3339, value); err == nil {
		return t.In(a.loc).Format(localMinute)
	}
	if t, err := time.ParseInLocation("2006-01-02T15:04:05", value, a.loc); err == nil {
		return t.Format(localMinute)
	}
	return value
}
