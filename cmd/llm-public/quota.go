package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	dailyLimit    = 100
	hourlyIPLimit = 30
)

type quotaState struct {
	Day   string
	Count int
	IPs   map[string][]time.Time
}

type quota struct {
	mu       sync.Mutex
	path     string
	location *time.Location
	now      func() time.Time
	state    quotaState
}

func openQuota(path string) (*quota, error) {
	loc, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		return nil, err
	}
	q := &quota{path: path, location: loc, now: time.Now}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return q, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &q.state); err != nil {
		return nil, err
	}
	return q, nil
}

func (q *quota) take(ip string) (string, error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	now := q.now()
	day := now.In(q.location).Format(time.DateOnly)
	count := 0
	if q.state.Day == day {
		count = q.state.Count
	}
	if count >= dailyLimit {
		return "daily limit reached", nil
	}

	next := quotaState{Day: day, Count: count + 1, IPs: make(map[string][]time.Time)}
	cutoff := now.Add(-time.Hour)
	for address, timestamps := range q.state.IPs {
		for _, timestamp := range timestamps {
			if timestamp.After(cutoff) {
				next.IPs[address] = append(next.IPs[address], timestamp)
			}
		}
	}
	if len(next.IPs[ip]) >= hourlyIPLimit {
		return "IP rate limit reached", nil
	}
	next.IPs[ip] = append(next.IPs[ip], now)
	if err := writeQuota(q.path, next); err != nil {
		return "", err
	}
	q.state = next
	return "", nil
}

func writeQuota(path string, state quotaState) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".quota-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err := json.NewEncoder(file).Encode(state); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
