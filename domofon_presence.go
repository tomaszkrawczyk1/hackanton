package main

import (
	"sort"
	"strings"
	"time"
	"unicode"
)

type presenceRange struct {
	start, end int64
	status     string
	priority   int
}

func (a *app) presence(now time.Time) (map[int64]map[string]any, error) {
	now = now.In(a.loc)
	end := now.AddDate(0, 0, 8)
	people, err := a.rows("SELECT id,presence,presence_at FROM users")
	if err != nil {
		return nil, err
	}
	events, err := a.rows("SELECT user_id,start,end,status FROM events WHERE hidden=0 AND end>? AND start<? AND end>start", now.Unix(), end.Unix())
	if err != nil {
		return nil, err
	}
	schedules, err := a.rows("SELECT user_id,weekday,start,end,status FROM fixed_schedules")
	if err != nil {
		return nil, err
	}
	ranges := map[int64][]presenceRange{}
	for _, v := range events {
		id := dbInt(v["user_id"])
		status, priority := textValue(v["status"]), 2
		if status == "home" {
			priority = 3
		}
		ranges[id] = append(ranges[id], presenceRange{dbInt(v["start"]), dbInt(v["end"]), status, priority})
	}
	for day := 0; day < 8; day++ {
		date := now.AddDate(0, 0, day)
		for _, v := range schedules {
			if dbInt(v["weekday"]) != int64((int(date.Weekday())+6)%7+1) {
				continue
			}
			prefix := date.Format(time.DateOnly) + "T"
			s, e, ok := a.eventTimes(prefix+textValue(v["start"]), prefix+textValue(v["end"]))
			if ok {
				id := dbInt(v["user_id"])
				ranges[id] = append(ranges[id], presenceRange{s.Unix(), e.Unix(), textValue(v["status"]), 1})
			}
		}
	}
	phones, err := a.rows("SELECT user_id FROM guard_devices WHERE user_id IS NOT NULL AND connected=1")
	if err != nil {
		return nil, err
	}
	wifi := make(map[int64]bool, len(phones))
	for _, phone := range phones {
		wifi[dbInt(phone["user_id"])] = true
	}
	out := map[int64]map[string]any{}
	for _, u := range people {
		id := dbInt(u["id"])
		p := textValue(u["presence"])
		manual := (p == "home" || p == "away") && time.Unix(dbInt(u["presence_at"]), 0).In(a.loc).Format(time.DateOnly) == now.Format(time.DateOnly)
		status, until := presenceAt(ranges[id], now.Unix())
		if manual {
			status, until = p, 0
		} else if wifi[id] {
			status, until = "home", 0
		}
		out[id] = map[string]any{"status": status, "until": until, "manual": manual, "wifi": wifi[id]}
	}
	return out, nil
}

func presenceAt(ranges []presenceRange, now int64) (string, int64) {
	statusAt := func(t int64) string {
		status, priority := "home", 0
		for _, r := range ranges {
			if r.start <= t && t < r.end && (r.priority > priority || r.priority == priority && r.status == "away") {
				status, priority = r.status, r.priority
			}
		}
		return status
	}
	current := statusAt(now)
	if current == "home" {
		return current, 0
	}
	boundaries := make([]int64, 0, len(ranges)*2)
	for _, r := range ranges {
		boundaries = append(boundaries, r.start, r.end)
	}
	sort.Slice(boundaries, func(i, j int) bool { return boundaries[i] < boundaries[j] })
	for _, t := range boundaries {
		if t > now && statusAt(t) == "home" {
			return current, t
		}
	}
	return current, 0
}

func visitorKey(s string) string {
	s = strings.NewReplacer("ą", "a", "ć", "c", "ę", "e", "ł", "l", "ń", "n", "ó", "o", "ś", "s", "ź", "z", "ż", "z").Replace(strings.ToLower(s))
	words := strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	return strings.Join(words, " ")
}

func matchVisitor(expected []map[string]any, name string) map[string]any {
	key := visitorKey(name)
	if key == "" {
		return nil
	}
	var match map[string]any
	for _, v := range expected {
		if visitorKey(textValue(v["name"])) == key {
			if match != nil {
				return nil
			}
			match = v
		}
	}
	return match
}
