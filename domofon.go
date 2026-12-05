package main

import (
	"crypto/subtle"
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

const visitLifetime = 10 * time.Minute

type domofonHub struct {
	sync.Mutex
	live   map[int64]chan map[string]any
	events map[chan map[string]any]int64
	text   sync.Map
}

func (h *domofonHub) broadcast(event map[string]any, member int64) {
	h.Lock()
	defer h.Unlock()
	for ch, id := range h.events {
		if member == 0 || id == member {
			select {
			case ch <- event:
			default:
			}
		}
	}
}

func (h *domofonHub) toVisit(id int64, event map[string]any) {
	h.Lock()
	defer h.Unlock()
	if ch := h.live[id]; ch != nil {
		select {
		case ch <- event:
		default:
		}
	}
}

func (a *app) domofonRoutes(m *http.ServeMux, on, ai func(string, handler)) {
	on("GET /api/domofon", a.domofonState)
	on("POST /api/domofon/visits", a.startVisit)
	on("POST /api/domofon/expected", a.addExpected)
	on("DELETE /api/domofon/expected/{id}", a.del("expected_visitors"))
	on("POST /api/domofon/schedules", a.addSchedule)
	on("DELETE /api/domofon/schedules/{id}", func(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
		_, err := a.db.Exec("DELETE FROM fixed_schedules WHERE id=? AND user_id=?", pathID(r), u.ID)
		return nil, err
	})
	on("POST /api/domofon/requests/{id}", a.answerDomofon)
	on("POST /api/domofon/visits/{id}/open", func(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
		_, err := a.openVisit(pathID(r), true)
		return nil, err
	})
	on("POST /api/mobile/push", a.registerExpo)
	on("POST /api/mobile/logout", a.logoutMobile)
	a.demoLoginRoutes(m)
	m.HandleFunc("POST /api/mobile/login", func(w http.ResponseWriter, r *http.Request) { v, err := a.loginMobile(r); reply(w, v, err) })
	m.HandleFunc("GET /api/domofon/events", a.domofonEvents)
	m.HandleFunc("GET /api/domofon/visits/{id}/live", a.domofonLive)
	for route, h := range map[string]handler{
		"GET /api/domofon/visits/{id}/text":  a.getVisitText,
		"POST /api/domofon/visits/{id}/text": a.visitText,
		"POST /api/domofon/visits/{id}/end":  a.endVisit,
	} {
		m.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) { v, err := h(w, r, nil); reply(w, v, err) })
	}
}

const visitFields = "id,mode,name,purpose,created,ended,outcome,opened"

func (a *app) visit(id int64) (map[string]any, error) {
	rows, err := a.rows("SELECT "+visitFields+" FROM visits WHERE id=?", id)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, userErr{404, "Brak wizyty."}
	}
	rows[0]["transcript"], err = a.rows("SELECT role,text,at FROM visit_transcript WHERE visit_id=? ORDER BY id", id)
	return rows[0], err
}

func (a *app) domofonState(_ http.ResponseWriter, _ *http.Request, u *user) (any, error) {
	now := a.now().Unix()
	visits, err := a.rows(`SELECT id,mode,name,purpose,created,opened,
		CASE WHEN ended=0 AND expires<=? THEN expires ELSE ended END ended,
		CASE WHEN ended=0 AND expires<=? AND outcome='pending' THEN 'ended' ELSE outcome END outcome
		FROM visits ORDER BY id DESC LIMIT 30`, now, now)
	if err != nil {
		return nil, err
	}
	for _, v := range visits {
		v["transcript"], err = a.rows("SELECT role,text,at FROM visit_transcript WHERE visit_id=? ORDER BY id", v["id"])
		if err != nil {
			return nil, err
		}
	}
	out := map[string]any{"visits": visits}
	out["requests"], err = a.rows("SELECT * FROM domofon_requests WHERE member_id IS NULL OR member_id=? ORDER BY id DESC LIMIT 100", u.ID)
	if err != nil {
		return nil, err
	}
	out["expected_visitors"], err = a.rows("SELECT id,user_id,name,purpose,start,end,action,instructions FROM expected_visitors WHERE end>? ORDER BY start", now)
	if err != nil {
		return nil, err
	}
	out["fixed_schedules"], err = a.rows("SELECT id,user_id,weekday,start,end,title,status FROM fixed_schedules ORDER BY weekday,start")
	return out, err
}

func (a *app) startVisit(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Mode string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Mode != "live" && in.Mode != "text" {
		return nil, bad("Wybierz tryb tekstowy lub głosowy.")
	}
	if !limits.ok(fmt.Sprintf("visit:%d", u.ID), 30, time.Hour) {
		return nil, userErr{429, "Limit wizyt na godzinę."}
	}
	raw := token(32)
	res, err := a.db.Exec("INSERT INTO visits(token,mode,created,expires) VALUES(?,?,?,?)", hash(raw), in.Mode, a.now().Unix(), a.now().Add(visitLifetime).Unix())
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err == nil {
		a.domofon.broadcast(map[string]any{"type": "domofon.visit", "visit_id": id}, 0)
	}
	return map[string]any{"id": id, "token": raw}, err
}

func bearer(r *http.Request) string {
	scheme, value, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if ok && strings.EqualFold(scheme, "Bearer") {
		return value
	}
	return ""
}

func (a *app) visitAuth(id int64, raw, mode string, active bool) error {
	var key, savedMode string
	var expires, ended int64
	if len(raw) != 64 {
		return userErr{401, "Nieprawidłowy token wizyty."}
	}
	err := a.db.QueryRow("SELECT token,mode,expires,ended FROM visits WHERE id=?", id).Scan(&key, &savedMode, &expires, &ended)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if err == sql.ErrNoRows || subtle.ConstantTimeCompare([]byte(hash(raw)), []byte(key)) != 1 || expires <= a.now().Unix() || mode != "" && mode != savedMode {
		return userErr{401, "Nieprawidłowy lub wygasły token wizyty."}
	}
	if active && ended != 0 {
		return userErr{409, "Wizyta już się skończyła."}
	}
	return nil
}

func (a *app) finishVisit(id int64) error {
	res, err := a.db.Exec("UPDATE visits SET ended=?,outcome=CASE WHEN outcome='pending' THEN 'ended' ELSE outcome END WHERE id=? AND ended=0", a.now().Unix(), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 1 {
		a.domofon.toVisit(id, map[string]any{"type": "domofon.end"})
		a.domofon.broadcast(map[string]any{"type": "domofon.visit", "visit_id": id}, 0)
	}
	return nil
}

func (a *app) endVisit(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	var in struct{ Token string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	id := pathID(r)
	if err := a.visitAuth(id, in.Token, "", false); err != nil {
		return nil, err
	}
	return nil, a.finishVisit(id)
}

func (a *app) getVisitText(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	id := pathID(r)
	if err := a.visitAuth(id, bearer(r), "text", false); err != nil {
		return nil, err
	}
	v, err := a.visit(id)
	return map[string]any{"visit": v}, err
}

func (a *app) appendVisit(db execer, id int64, role, text string) error {
	if text = clip(text, 4000); text == "" {
		return nil
	}
	_, err := db.Exec("INSERT INTO visit_transcript(visit_id,role,text,at) VALUES(?,?,?,?)", id, role, text, a.now().Unix())
	return err
}

type expectedInput struct{ Name, Purpose, Start, End, Action, Instructions string }

func (a *app) validateExpected(in expectedInput) (int64, int64, error) {
	s, e, ok := a.eventTimes(in.Start, in.End)
	if !ok || visitorKey(clip(in.Name, 100)) == "" || e.Unix() <= a.now().Unix() {
		return 0, 0, bad("Podaj nazwę gościa oraz przyszłe okno wizyty.")
	}
	if in.Action != "open" && in.Action != "leave_package" && in.Action != "message" {
		return 0, 0, bad("Wybierz instrukcję dla domofonu.")
	}
	if in.Action != "open" && clip(in.Instructions, 500) == "" {
		return 0, 0, bad("Wpisz instrukcję dla gościa.")
	}
	return s.Unix(), e.Unix(), nil
}

func (a *app) addExpected(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in expectedInput
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	s, e, err := a.validateExpected(in)
	if err != nil {
		return nil, err
	}
	res, err := a.db.Exec("INSERT INTO expected_visitors(user_id,name,purpose,start,end,action,instructions) VALUES(?,?,?,?,?,?,?)", u.ID, clip(in.Name, 100), clip(in.Purpose, 300), s, e, in.Action, clip(in.Instructions, 500))
	return createdID(res, err)
}

type scheduleInput struct {
	Weekday                   int
	Start, End, Title, Status string
}

func validSchedule(in scheduleInput) bool {
	s, e1 := time.Parse("15:04", in.Start)
	e, e2 := time.Parse("15:04", in.End)
	return in.Weekday >= 1 && in.Weekday <= 7 && e1 == nil && e2 == nil && s.Format("15:04") == in.Start && e.Format("15:04") == in.End && e.After(s) && (in.Status == "home" || in.Status == "away") && clip(in.Title, 100) != ""
}

func (a *app) addSchedule(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in scheduleInput
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if !validSchedule(in) {
		return nil, bad("Podaj poprawny tygodniowy slot obecności.")
	}
	res, err := a.db.Exec("INSERT INTO fixed_schedules(user_id,weekday,start,end,title,status) VALUES(?,?,?,?,?,?)", u.ID, in.Weekday, in.Start, in.End, clip(in.Title, 100), in.Status)
	return createdID(res, err)
}

func createdID(res sql.Result, err error) (any, error) {
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	return map[string]any{"id": id}, err
}
