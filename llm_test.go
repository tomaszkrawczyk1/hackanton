package main

import "testing"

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
