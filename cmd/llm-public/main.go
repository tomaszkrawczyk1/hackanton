package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"time"
	_ "time/tzdata"
)

const (
	completionPath = "/v1/chat/completions"
	model          = "opencode/deepseek-v4.1-flash-1017"
	maxBody        = 8 << 20
	maxTokens      = 4000
)

type proxy struct {
	tokenHash [sha256.Size]byte
	upstream  string
	client    *http.Client
	quota     *quota
}

func (p proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != completionPath {
		fail(w, http.StatusNotFound, "not found")
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		fail(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	hash := sha256.Sum256([]byte(token))
	if subtle.ConstantTimeCompare(hash[:], p.tokenHash[:]) != 1 || !ok {
		w.Header().Set("WWW-Authenticate", "Bearer")
		fail(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		var sizeErr *http.MaxBytesError
		if errors.As(err, &sizeErr) {
			fail(w, http.StatusRequestEntityTooLarge, "request body too large")
			return
		}
		fail(w, http.StatusBadRequest, "could not read request body")
		return
	}
	body, err = prepareBody(body)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if message, err := p.quota.take(clientIP(r)); err != nil {
		log.Printf("quota: %v", err)
		fail(w, http.StatusServiceUnavailable, "quota unavailable")
		return
	} else if message != "" {
		fail(w, http.StatusTooManyRequests, message)
		return
	}

	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, p.upstream, bytes.NewReader(body))
	if err != nil {
		log.Printf("upstream request: %v", err)
		fail(w, http.StatusBadGateway, "upstream unavailable")
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		log.Printf("upstream response: %v", err)
		status := http.StatusBadGateway
		var timeout net.Error
		if errors.As(err, &timeout) && timeout.Timeout() {
			status = http.StatusGatewayTimeout
		}
		fail(w, status, "upstream unavailable")
		return
	}
	defer resp.Body.Close()
	contentType := resp.Header.Get("Content-Type")
	if contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(resp.StatusCode)
	if _, err := io.Copy(w, resp.Body); err != nil {
		log.Printf("copy upstream response: %v", err)
	}
}

func prepareBody(body []byte) ([]byte, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(body, &fields); err != nil || fields == nil {
		return nil, errors.New("expected a JSON object")
	}
	for key := range fields {
		for _, name := range []string{"model", "stream", "stream_options", "max_tokens", "max_completion_tokens"} {
			if key != name && strings.EqualFold(key, name) {
				delete(fields, key)
			}
		}
	}
	fields["model"], _ = json.Marshal(model)
	fields["stream"] = json.RawMessage("false")
	delete(fields, "stream_options")

	// Normalize the newer token limit field to the gateway's max_tokens field.
	limit := int64(maxTokens)
	for _, name := range []string{"max_tokens", "max_completion_tokens"} {
		raw := fields[name]
		if raw == nil || bytes.Equal(raw, []byte("null")) {
			continue
		}
		var requested int64
		if json.Unmarshal(raw, &requested) != nil || requested < 1 {
			return nil, errors.New(name + " must be a positive integer")
		}
		limit = min(limit, requested)
	}
	delete(fields, "max_completion_tokens")
	fields["max_tokens"], _ = json.Marshal(limit)
	return json.Marshal(fields)
}

func clientIP(r *http.Request) string {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	peer, _ := netip.ParseAddr(host)
	if peer.IsLoopback() {
		// Caddy accepts this header from Cloudflare IPs and replaces it on direct requests.
		if ip, err := netip.ParseAddr(r.Header.Get("Cf-Connecting-Ip")); err == nil && ip.Zone() == "" {
			return ip.Unmap().String()
		}
	}
	return peer.Unmap().String()
}

func fail(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]map[string]string{"error": {"message": message}})
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	token := os.Getenv("LLM_PUBLIC_TOKEN")
	if token == "" {
		raw, err := os.ReadFile(env("LLM_PUBLIC_TOKEN_FILE", "token"))
		if err != nil {
			log.Fatal(err)
		}
		token = strings.TrimSpace(string(raw))
	}
	if raw, err := hex.DecodeString(token); err != nil || len(raw) != 32 {
		log.Fatal("expected a token consisting of 32 hex-encoded bytes")
	}
	limits, err := openQuota(env("LLM_PUBLIC_QUOTA_FILE", "quota.json"))
	if err != nil {
		log.Fatal(err)
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	handler := proxy{
		tokenHash: sha256.Sum256([]byte(token)),
		upstream:  "http://127.0.0.1:8484" + completionPath,
		client: &http.Client{
			Transport:     transport,
			Timeout:       120 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		quota: limits,
	}
	server := &http.Server{
		Addr:              env("LLM_PUBLIC_ADDR", "127.0.0.1:8798"),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      160 * time.Second,
	}
	log.Fatal(server.ListenAndServe())
}
