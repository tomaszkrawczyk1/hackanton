package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"time"
)

type domToolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type domMessage struct {
	Role       string        `json:"role"`
	Content    string        `json:"content"`
	ToolCalls  []domToolCall `json:"tool_calls,omitempty"`
	ToolCallID string        `json:"tool_call_id,omitempty"`
}

type domLLM struct{ url, key, model string }

func (a *app) domLLM() domLLM {
	base, key := a.llm, a.llmKey
	if base == "" || base == publicLLMURL {
		base, key = env("LLM_URL", "http://127.0.0.1:8484/v1"), env("LLM_KEY", "")
	}
	return domLLM{base, key, env("LLM_MODEL", model)}
}

func (l domLLM) chat(ctx context.Context, session string, messages []domMessage, tools []domTool) (domMessage, error) {
	var empty domMessage
	wrapped := make([]map[string]any, 0, len(tools))
	for _, tool := range tools {
		wrapped = append(wrapped, map[string]any{"type": "function", "function": map[string]any{
			"name": tool.Name, "description": tool.Description, "parameters": tool.Parameters,
		}})
	}
	body, err := json.Marshal(map[string]any{"model": l.model, "messages": messages, "tools": wrapped})
	if err != nil {
		return empty, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(l.url, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil || req.URL.User != nil || req.URL.Hostname() == "" {
		return empty, errAI
	}
	ip, _ := netip.ParseAddr(req.URL.Hostname())
	if req.URL.Scheme != "https" && !(req.URL.Scheme == "http" && ip.IsLoopback()) {
		return empty, errAI
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-OpenCode-Session", session)
	if l.key != "" {
		req.Header.Set("Authorization", "Bearer "+l.key)
	}
	res, err := llmClient.Do(req)
	if err != nil {
		return empty, errAI
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return empty, userErr{429, "Limit modelu tekstowego. Spróbuj za chwilę."}
	}
	if res.StatusCode != 200 {
		return empty, errAI
	}
	var parsed struct {
		Choices []struct{ Message domMessage }
	}
	err = json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&parsed)
	if err != nil || len(parsed.Choices) == 0 {
		return empty, errAI
	}
	m := parsed.Choices[0].Message
	m.Role = "assistant"
	return m, nil
}

func (a *app) visitText(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	var in struct{ Token, Text string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	id := pathID(r)
	if err := a.visitAuth(id, in.Token, "text", true); err != nil {
		return nil, err
	}
	text := clip(in.Text, 700)
	if text == "" {
		return nil, bad("Napisz wiadomość do domofonu.")
	}
	if _, busy := a.domofon.text.LoadOrStore(id, true); busy {
		return nil, userErr{409, "Domofon jeszcze odpowiada."}
	}
	defer a.domofon.text.Delete(id)
	if !limits.ok("domofon-text:"+hash(in.Token), 30, visitLifetime) {
		return nil, userErr{429, "Limit wiadomości wizyty."}
	}
	history, err := a.rows("SELECT role,text FROM (SELECT id,role,text FROM visit_transcript WHERE visit_id=? ORDER BY id DESC LIMIT 20) ORDER BY id", id)
	if err != nil {
		return nil, err
	}
	msgs := []domMessage{{Role: "system", Content: domofonPrompt}}
	for _, h := range history {
		message := domMessage{Content: textValue(h["text"])}
		switch h["role"] {
		case "visitor":
			message.Role = "user"
		case "assistant":
			message.Role = "assistant"
		default:
			message.Role = "user"
			message.Content = "Zapis serwera: " + message.Content
		}
		msgs = append(msgs, message)
	}
	msgs = append(msgs, domMessage{Role: "user", Content: text})
	if err = a.appendVisit(a.db, id, "visitor", text); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 55*time.Second)
	defer cancel()
	var answer string
	for round := 0; round < 6; round++ {
		m, err := a.domLLM().chat(ctx, hash(in.Token)[:32], msgs, visitorTools)
		if err != nil {
			return nil, err
		}
		if len(m.ToolCalls) == 0 {
			answer = clip(m.Content, 1600)
			break
		}
		if len(m.ToolCalls) > 8 {
			return nil, errAI
		}
		msgs = append(msgs, m)
		for _, call := range m.ToolCalls {
			result := a.runVisitorTool(id, call.Function.Name, call.Function.Arguments)
			data, _ := json.Marshal(result)
			msgs = append(msgs, domMessage{Role: "tool", ToolCallID: call.ID, Content: string(data)})
		}
	}
	if answer == "" {
		return nil, errAI
	}
	if err = a.appendVisit(a.db, id, "assistant", answer); err != nil {
		return nil, err
	}
	v, err := a.visit(id)
	return map[string]any{"reply": answer, "visit": v}, err
}

var chatResultTool = domTool{
	Type: "function", Name: "propose_actions", Description: "Zwróć odpowiedź i propozycje zmian do zatwierdzenia przez domownika.",
	Parameters: map[string]any{"type": "object", "required": []string{"reply", "actions"}, "properties": map[string]any{
		"reply": map[string]string{"type": "string"},
		"actions": map[string]any{"type": "array", "items": map[string]any{"type": "object", "properties": map[string]any{
			"type":  map[string]any{"type": "string", "enum": []string{"event", "cancel", "shopping", "expected", "schedule", "domofon_reply"}},
			"title": map[string]string{"type": "string"}, "name": map[string]string{"type": "string"},
			"start": map[string]string{"type": "string"}, "end": map[string]string{"type": "string"},
			"purpose": map[string]string{"type": "string"}, "action": map[string]string{"type": "string"},
			"instructions": map[string]string{"type": "string"}, "status": map[string]string{"type": "string"},
			"weekday": map[string]string{"type": "integer"}, "id": map[string]string{"type": "integer"}, "text": map[string]string{"type": "string"},
		}, "required": []string{"type"}}},
	}},
}

func parseChatResult(m domMessage, out any) error {
	for _, call := range m.ToolCalls {
		if call.Function.Name == chatResultTool.Name {
			if json.Unmarshal([]byte(call.Function.Arguments), out) != nil {
				return errAI
			}
			return nil
		}
	}
	content := strings.TrimSpace(m.Content)
	if i, j := strings.Index(content, "{"), strings.LastIndex(content, "}"); i >= 0 && j >= i {
		content = content[i : j+1]
	}
	if len(content) > 0 && content[0] == '{' && json.Unmarshal([]byte(content), out) == nil {
		return nil
	}
	return errAI
}

func (a *app) askChat(ctx context.Context, session string, out any, msgs []msg) error {
	m := make([]domMessage, 0, len(msgs))
	for _, v := range msgs {
		m = append(m, domMessage{Role: v.Role, Content: textValue(v.Content)})
	}
	ctx, cancel := context.WithTimeout(ctx, 55*time.Second)
	defer cancel()
	if env("CHAT_AGENT", "llm") == "hermes" {
		h := domLLM{env("HERMES_URL", "http://127.0.0.1:8642/v1"), env("HERMES_KEY", ""), env("HERMES_MODEL", "hermes")}
		hermesCtx, stop := context.WithTimeout(ctx, 15*time.Second)
		result, err := h.chat(hermesCtx, session, m, []domTool{chatResultTool})
		stop()
		if err == nil && parseChatResult(result, out) == nil {
			return nil
		}
	}
	result, err := a.domLLM().chat(ctx, session, m, []domTool{chatResultTool})
	if err != nil {
		return err
	}
	return parseChatResult(result, out)
}

// A date-only announcement covers the rest of the day. A bare number such
// as an apartment number is not a time. Preserve explicit hours and day parts.
func todayWithoutTime(text string) bool {
	key := " " + visitorKey(text) + " "
	return (strings.Contains(key, " dzis ") || strings.Contains(key, " dzisiaj ")) && !visitTimeHint.MatchString(key) && !visitClock.MatchString(text)
}

var visitTimeHint = regexp.MustCompile(`\b(jutro|pojutrze|rano|wieczorem|poludnie|poludniu|polnocy|godzin[a-z]*|polgodzin[a-z]*|kwadrans|poniedzialek|wtorek|srode|czwartek|piatek|sobote|niedziele)\b|\b(o|okolo|po|przed|od|do|miedzy|za) [0-9]`)
var visitClock = regexp.MustCompile(`\b[0-9]{1,2}[:.][0-9]{2}\b`)
