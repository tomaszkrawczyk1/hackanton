package main

import (
	"errors"
	"fmt"
	"net/http"
	"os"
)

var llmClient = &http.Client{
	Transport:     &http.Transport{},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

const model = "opencode/deepseek-v4.1-flash-1017"

const publicLLMURL = "https://dashboard.zxcvbnms.dev/llm/v1"

func llmConfig() (baseURL, key string) {
	if baseURL = os.Getenv("LLM_URL"); baseURL != "" {
		return baseURL, os.Getenv("LLM_KEY")
	}
	return publicLLMURL, publicLLMKey
}

type msg struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

var errAI = userErr{502, "AI teraz nie odpowiada. Spróbuj jeszcze raz za chwilę."}

type userErr struct {
	code int
	text string
}

func (e userErr) Error() string { return e.text }

func bad(f string, v ...any) error { return userErr{400, fmt.Sprintf(f, v...)} }

func asUserErr(err error) (userErr, bool) {
	var u userErr
	ok := errors.As(err, &u)
	return u, ok
}
