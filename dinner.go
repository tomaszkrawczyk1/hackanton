package main

import (
	"cmp"
	"net/http"
	"slices"
	"time"
)

// Shared dinner: hours of the day, days to check and the shortest useful time in seconds.
const (
	dinnerFrom   = 16
	dinnerTo     = 21
	dinnerDays   = 7
	dinnerLength = 60 * 60
)

func (a *app) dinner(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Eaters []int64 }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	eaters, err := a.eaters(in.Eaters)
	if err != nil {
		return nil, err
	}
	start, err := a.dinnerStart(eaters)
	return map[string]int64{"start": start}, err
}

// dinnerStart returns the nearest time when all eaters are home, or 0.
func (a *app) dinnerStart(eaters []map[string]any) (int64, error) {
	now := a.now().In(a.loc)
	at := func(day, hour int) int64 {
		return time.Date(now.Year(), now.Month(), now.Day()+day, hour, 0, 0, 0, a.loc).Unix()
	}
	presence, err := a.presence(now)
	if err != nil {
		return 0, err
	}
	type span struct{ start, end int64 }
	busy := []span{}
	// Manual presence replaces the calendar until midnight.
	calendarFrom := map[int64]int64{}
	for _, e := range eaters {
		id := e["id"].(int64)
		calendarFrom[id] = now.Unix()
		if presence[id]["manual"] == true {
			calendarFrom[id] = at(1, 0)
			if presence[id]["status"] == "away" {
				busy = append(busy, span{now.Unix(), at(1, 0)})
			}
		}
	}
	events, err := a.rows("SELECT user_id,start,end FROM events WHERE hidden=0 AND end>start AND end>? AND start<?", now.Unix(), at(dinnerDays, 0))
	if err != nil {
		return 0, err
	}
	for _, e := range events {
		from, eats := calendarFrom[dbInt(e["user_id"])]
		if end := dbInt(e["end"]); eats && end > from {
			busy = append(busy, span{max(dbInt(e["start"]), from), end})
		}
	}
	slices.SortFunc(busy, func(x, y span) int { return cmp.Compare(x.start, y.start) })
	for day := range dinnerDays {
		start := max(at(day, dinnerFrom), now.Unix())
		for _, b := range busy {
			if b.start >= start+dinnerLength {
				break
			}
			start = max(start, b.end)
		}
		if start+dinnerLength <= at(day, dinnerTo) {
			return start, nil
		}
	}
	return 0, nil
}
