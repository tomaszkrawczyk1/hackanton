package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

const freeLiveModel = "gemini-free/gemini-3.8-live"

var liveSlots = make(chan struct{}, 2)

var domofonUpgrader = websocket.Upgrader{CheckOrigin: func(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && strings.EqualFold(u.Host, r.Host) && (u.Scheme == "https" || u.Scheme == "http" && env("INSECURE", "") != "")
}}

func socketWrite(c *websocket.Conn, event map[string]any) error {
	c.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return c.WriteJSON(event)
}

type socketFrame struct {
	data map[string]any
	err  error
}

func readSocket(ctx context.Context, c *websocket.Conn, limit int64) <-chan socketFrame {
	frames := make(chan socketFrame, 8)
	c.SetReadLimit(limit)
	go func() {
		defer close(frames)
		for {
			var data map[string]any
			err := c.ReadJSON(&data)
			select {
			case frames <- socketFrame{data, err}:
			case <-ctx.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	return frames
}

func (a *app) domofonEvents(w http.ResponseWriter, r *http.Request) {
	u, err := a.auth(r)
	if err != nil {
		reply(w, nil, err)
		return
	}
	c, err := domofonUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer c.Close()
	h := &a.domofon
	ch := make(chan map[string]any, 32)
	h.Lock()
	if h.events == nil {
		h.events = make(map[chan map[string]any]int64)
	}
	h.events[ch] = u.ID
	h.Unlock()
	defer func() { h.Lock(); delete(h.events, ch); h.Unlock() }()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	frames := readSocket(ctx, c, 4096)
	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	if socketWrite(c, map[string]any{"type": "domofon.ready"}) != nil {
		return
	}
	for {
		select {
		case <-frames:
			return
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			if _, err := a.auth(r); err != nil {
				return
			}
			if c.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
				return
			}
		case event := <-ch:
			if socketWrite(c, event) != nil {
				return
			}
		}
	}
}

func (a *app) liveFallback(c *websocket.Conn, id int64) {
	now := a.now()
	res, err := a.db.Exec("UPDATE visits SET mode='text',expires=? WHERE id=? AND mode='live' AND ended=0", now.Add(visitLifetime).Unix(), id)
	if err == nil {
		if n, _ := res.RowsAffected(); n == 1 {
			_ = socketWrite(c, map[string]any{"type": "domofon.fallback", "mode": "text", "message": "Rozmowa głosowa jest niedostępna. Możesz kontynuować na czacie."})
			a.domofon.broadcast(map[string]any{"type": "domofon.visit", "visit_id": id}, 0)
			return
		}
	}
	_ = socketWrite(c, map[string]any{"type": "error", "error": map[string]string{"message": "Wizyta jest nieaktywna."}})
}

func (a *app) domofonLive(w http.ResponseWriter, r *http.Request) {
	id := pathID(r)
	if err := a.visitAuth(id, r.URL.Query().Get("token"), "live", true); err != nil {
		reply(w, nil, err)
		return
	}
	h := &a.domofon
	ch := make(chan map[string]any, 64)
	h.Lock()
	if h.live == nil {
		h.live = make(map[int64]chan map[string]any)
	}
	if h.live[id] != nil {
		h.Unlock()
		reply(w, nil, userErr{409, "Wizyta ma już aktywne połączenie."})
		return
	}
	h.live[id] = ch
	h.Unlock()
	defer func() { h.Lock(); delete(h.live, id); h.Unlock() }()
	c, err := domofonUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer c.Close()
	select {
	case liveSlots <- struct{}{}:
		defer func() { <-liveSlots }()
	default:
		a.liveFallback(c, id)
		return
	}
	var expires int64
	if err = a.db.QueryRow("SELECT expires FROM visits WHERE id=?", id).Scan(&expires); err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(max(1, expires-a.now().Unix()))*time.Second)
	defer cancel()
	addr, err := url.Parse(env("LIVE_URL", "ws://127.0.0.1:8484/v1/realtime"))
	if err != nil || addr.User != nil || (addr.Scheme != "ws" && addr.Scheme != "wss") {
		a.liveFallback(c, id)
		return
	}
	query := addr.Query()
	query.Set("model", env("LIVE_MODEL", freeLiveModel))
	addr.RawQuery = query.Encode()
	headers := http.Header{}
	if key := env("LIVE_KEY", env("LLM_KEY", "")); key != "" {
		headers.Set("Authorization", "Bearer "+key)
	}
	dialer := websocket.Dialer{HandshakeTimeout: 8 * time.Second}
	gateway, res, err := dialer.DialContext(ctx, addr.String(), headers)
	if err != nil {
		if res != nil && res.Body != nil {
			res.Body.Close()
		}
		a.liveFallback(c, id)
		return
	}
	defer gateway.Close()
	config := map[string]any{"type": "session.update", "session": map[string]any{
		"instructions": domofonPrompt, "voice": env("LIVE_VOICE", "Kore"), "language": "pl-PL", "tools": visitorTools,
	}}
	if socketWrite(gateway, config) != nil {
		a.liveFallback(c, id)
		return
	}
	if a.proxyLive(ctx, id, c, gateway, ch) {
		a.liveFallback(c, id)
	} else {
		_ = a.finishVisit(id)
	}
}

func liveMessage(text string) map[string]any {
	return map[string]any{"type": "conversation.item.create", "item": map[string]any{
		"type": "message", "role": "user", "content": []map[string]string{{"type": "input_text", "text": text}},
	}}
}

func liveClientEvent(event map[string]any) (map[string]any, string) {
	t := textValue(event["type"])
	switch t {
	case "input_audio_buffer.append":
		audio := textValue(event["audio"])
		if len(audio) == 0 || len(audio) > 48*1024 {
			return nil, ""
		}
		raw, err := base64.StdEncoding.DecodeString(audio)
		if err != nil || len(raw)%2 != 0 {
			return nil, ""
		}
		return map[string]any{"type": t, "audio": audio}, ""
	case "input_audio_buffer.commit", "response.create":
		return map[string]any{"type": t}, ""
	case "conversation.item.create":
		item, ok := event["item"].(map[string]any)
		if !ok || item["type"] != "message" || item["role"] != "user" {
			return nil, ""
		}
		content, ok := item["content"].([]any)
		if !ok || len(content) != 1 {
			return nil, ""
		}
		part, ok := content[0].(map[string]any)
		if !ok || part["type"] != "input_text" {
			return nil, ""
		}
		if text := clip(textValue(part["text"]), 500); text != "" {
			return liveMessage(text), text
		}
	}
	return nil, ""
}

func (a *app) proxyLive(ctx context.Context, id int64, c, gateway *websocket.Conn, events <-chan map[string]any) bool {
	client := readSocket(ctx, c, 64<<10)
	upstream := readSocket(ctx, gateway, 2<<20)
	setup := time.NewTimer(10 * time.Second)
	defer setup.Stop()
	ready := false
	seenCalls := map[string]bool{}
	var assistant, input, recorded string
	flushAssistant := func() { _ = a.appendVisit(a.db, id, "assistant", assistant); assistant = "" }
	defer flushAssistant()
	for {
		select {
		case <-ctx.Done():
			return true
		case <-setup.C:
			if !ready {
				return true
			}
		case evt := <-events:
			switch evt["type"] {
			case "domofon.end":
				return false
			case "domofon.member_reply":
				msg := "Wiadomość od domownika przekazana przez serwer: " + textValue(evt["text"])
				if socketWrite(gateway, liveMessage(msg)) != nil || socketWrite(gateway, map[string]any{"type": "response.create"}) != nil {
					return true
				}
			default:
				if socketWrite(c, evt) != nil {
					return false
				}
			}
		case frame, ok := <-client:
			if !ok || frame.err != nil {
				return false
			}
			if !ready {
				continue
			}
			evt, text := liveClientEvent(frame.data)
			if evt == nil {
				continue
			}
			if text != "" {
				_ = a.appendVisit(a.db, id, "visitor", text)
			}
			if socketWrite(gateway, evt) != nil {
				return true
			}
		case frame, ok := <-upstream:
			if !ok || frame.err != nil {
				return true
			}
			ev := frame.data
			switch ev["type"] {
			case "session.updated":
				if ready {
					continue
				}
				ready = true
				setup.Stop()
				if socketWrite(c, map[string]any{"type": "domofon.ready"}) != nil {
					return false
				}
			case "error", "session.go_away":
				return true
			case "conversation.item.input_audio_transcription.delta":
				if len(input) < 16000 {
					input += textValue(ev["delta"])
				}
			case "conversation.item.input_audio_transcription.completed":
				if transcript := textValue(ev["transcript"]); transcript != recorded {
					_ = a.appendVisit(a.db, id, "visitor", transcript)
				}
				input, recorded = "", ""
				if socketWrite(c, ev) != nil {
					return false
				}
			case "response.audio_transcript.delta":
				if len(assistant) < 16000 {
					assistant += textValue(ev["delta"])
				}
				if socketWrite(c, ev) != nil {
					return false
				}
			case "response.audio.delta":
				if socketWrite(c, ev) != nil {
					return false
				}
			case "response.done":
				flushAssistant()
				if socketWrite(c, map[string]any{"type": "response.done"}) != nil {
					return false
				}
			case "response.function_call_arguments.done":
				call, name := textValue(ev["call_id"]), textValue(ev["name"])
				if call == "" || seenCalls[call] {
					continue
				}
				if len(seenCalls) >= 80 {
					return true
				}
				seenCalls[call] = true
				if input != "" && input != recorded {
					_ = a.appendVisit(a.db, id, "visitor", input)
					recorded = input
				}
				result := a.runVisitorTool(id, name, textValue(ev["arguments"]))
				data, _ := json.Marshal(result)
				if socketWrite(gateway, map[string]any{"type": "conversation.item.create", "item": map[string]any{
					"type": "function_call_output", "call_id": call, "name": name, "output": string(data),
				}}) != nil {
					return true
				}
			}
		}
	}
}
