package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"time"
)

// Strażnik: symulacja czujnika drzwi i domowego Wi-Fi.
// Zaufane urządzenia to telefony kont (jeden na konto), pozostałe to urządzenia gości.
// Stan odliczania trzyma tabela settings: guard_status, guard_deadline, guard_delay.

const guardDeviceName = "CASE WHEN d.user_id IS NULL THEN d.name ELSE 'Telefon: '||u.name END"

type guardNote struct {
	userID           int64
	key, title, body string
}

// guardRun is one guard transaction; notifications wait until it commits.
type guardRun struct {
	tx    *sql.Tx
	now   time.Time
	notes []guardNote
}

func (g *guardRun) get(k string) string {
	var v string
	g.tx.QueryRow("SELECT value FROM settings WHERE key=?", k).Scan(&v)
	return v
}

func (g *guardRun) setStatus(status string, deadline int64) error {
	if err := setSetting(g.tx, "guard_status", status); err != nil {
		return err
	}
	return setSetting(g.tx, "guard_deadline", strconv.FormatInt(deadline, 10))
}

func (g *guardRun) status() (string, int64) {
	status := g.get("guard_status")
	if status == "" {
		status = "idle"
	}
	deadline, _ := strconv.ParseInt(g.get("guard_deadline"), 10, 64)
	return status, deadline
}

// log adds an event; it is demo data when it concerns a demo device or user.
func (g *guardRun) log(kind, text string, deviceID, userID any) (int64, error) {
	res, err := g.tx.Exec(`INSERT INTO guard_log(kind,text,created,device_id,user_id,demo) VALUES(?,?,?,?,?,
		coalesce((SELECT demo FROM guard_devices WHERE id=?),0) OR coalesce((SELECT demo FROM users WHERE id=?),0))`,
		kind, text, g.now.Unix(), deviceID, userID, deviceID, userID)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// notifyHousehold queues a notification for every real account.
func (g *guardRun) notifyHousehold(logID int64, title, body string) error {
	rows, err := g.tx.Query("SELECT id FROM users WHERE demo=0")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return err
		}
		g.notes = append(g.notes, guardNote{id, fmt.Sprintf("guard:%d", logID), title, body})
	}
	return rows.Err()
}

func (g *guardRun) trustedHome() (bool, error) {
	var n int
	err := g.tx.QueryRow("SELECT count(*) FROM guard_devices WHERE user_id IS NOT NULL AND connected=1").Scan(&n)
	return n > 0, err
}

// expire raises the alarm when the countdown has run out.
func (g *guardRun) expire() error {
	status, deadline := g.status()
	if status != "counting" || g.now.Unix() < deadline {
		return nil
	}
	if err := g.setStatus("alarm", deadline); err != nil {
		return err
	}
	id, err := g.log("alarm", "Alarm: nikt z domowników ani znany gość nie połączył się z Wi-Fi.", nil, nil)
	if err != nil {
		return err
	}
	return g.notifyHousehold(id, "Alarm w domu", "Ktoś wszedł, a nikt z domowników nie wrócił. Sprawdź Strażnika.")
}

func ensurePhones(db execer) error {
	_, err := db.Exec(`INSERT INTO guard_devices(user_id,demo) SELECT id,demo FROM users
		WHERE id NOT IN (SELECT user_id FROM guard_devices WHERE user_id IS NOT NULL)`)
	return err
}

// guardUpdate fires an overdue alarm, runs fn and sends notifications after commit.
func (a *app) guardUpdate(ctx context.Context, fn func(g *guardRun) error) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	g := &guardRun{tx: tx, now: a.now()}
	if err := ensurePhones(tx); err != nil {
		return err
	}
	if err := g.expire(); err != nil {
		return err
	}
	if fn != nil {
		if err := fn(g); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	for _, n := range g.notes {
		a.notifyAt(n.userID, n.key, n.title, n.body, g.now)
	}
	return nil
}

// guardCheck is cheap when nothing is counting down, so it can run every second.
func (a *app) guardCheck(ctx context.Context) error {
	deadline, _ := strconv.ParseInt(a.setting("guard_deadline"), 10, 64)
	if a.setting("guard_status") != "counting" || a.now().Unix() < deadline {
		return nil
	}
	return a.guardUpdate(ctx, nil)
}

// guardLoop checks the stored deadline at start and then every second.
func (a *app) guardLoop(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		keepLoopRunning("strażnik", func() {
			if err := a.guardCheck(ctx); err != nil && ctx.Err() == nil {
				log.Print("strażnik: ", err)
			}
		})
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func guardDelay(v string) int {
	d, err := strconv.Atoi(v)
	if err != nil || d < 10 || d > 60 {
		return 60
	}
	return d
}

func (a *app) guardState() (map[string]any, error) {
	if err := ensurePhones(a.db); err != nil {
		return nil, err
	}
	status := a.setting("guard_status")
	if status == "" {
		status = "idle"
	}
	deadline, _ := strconv.ParseInt(a.setting("guard_deadline"), 10, 64)
	if status == "idle" {
		deadline = 0
	}
	out := map[string]any{"status": status, "deadline": deadline, "delay": guardDelay(a.setting("guard_delay"))}
	var err error
	if out["devices"], err = a.rows(`SELECT d.id,` + guardDeviceName + ` name,d.user_id IS NOT NULL trusted,d.connected,d.user_id
		FROM guard_devices d LEFT JOIN users u ON u.id=d.user_id ORDER BY d.user_id IS NULL,d.id`); err != nil {
		return nil, err
	}
	out["log"], err = a.rows("SELECT id,kind,text,created,device_id,user_id FROM guard_log ORDER BY created DESC,id DESC LIMIT 30")
	return out, err
}

func (a *app) guardDoor(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		home, err := g.trustedHome()
		if err != nil {
			return err
		}
		status, _ := g.status()
		switch {
		case home:
			_, err = g.log("door", "Drzwi otwarte, ktoś z domowników jest w domu.", nil, nil)
		case status != "idle":
			_, err = g.log("door", "Drzwi otwarte ponownie.", nil, nil)
		default:
			delay := guardDelay(g.get("guard_delay"))
			if err := g.setStatus("counting", g.now.Unix()+int64(delay)); err != nil {
				return err
			}
			_, err = g.log("countdown", fmt.Sprintf("Wejście, nikogo z domowników nie ma. Odliczanie %d s.", delay), nil, nil)
		}
		return err
	})
}

func (a *app) guardWifi(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct {
		ID        int64
		Connected bool
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		var name string
		var owner sql.NullInt64
		var connected bool
		err := g.tx.QueryRow("SELECT "+guardDeviceName+",d.user_id,d.connected FROM guard_devices d LEFT JOIN users u ON u.id=d.user_id WHERE d.id=?",
			in.ID).Scan(&name, &owner, &connected)
		if err == sql.ErrNoRows {
			return userErr{404, "Nie ma takiego urządzenia."}
		}
		if err != nil || connected == in.Connected {
			return err
		}
		if _, err := g.tx.Exec("UPDATE guard_devices SET connected=? WHERE id=?", in.Connected, in.ID); err != nil {
			return err
		}
		if !in.Connected {
			_, err = g.log("wifi", name+" rozłącza się z Wi-Fi.", in.ID, nil)
			return err
		}
		if status, _ := g.status(); status != "counting" {
			_, err = g.log("wifi", name+" łączy się z Wi-Fi.", in.ID, nil)
			return err
		}
		if err := g.setStatus("idle", 0); err != nil {
			return err
		}
		if owner.Valid {
			_, err = g.log("ok", name+" w domu. Odliczanie przerwane.", in.ID, owner.Int64)
			return err
		}
		id, err := g.log("guest", "Gość: "+name+". Odliczanie przerwane, bez alarmu.", in.ID, nil)
		if err != nil {
			return err
		}
		return g.notifyHousehold(id, "Gość w domu", "Do domu wszedł gość: "+name+".")
	})
}

func (a *app) guardDismiss(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		if status, _ := g.status(); status != "alarm" {
			return userErr{409, "Alarm nie jest włączony."}
		}
		if err := g.setStatus("idle", 0); err != nil {
			return err
		}
		_, err := g.log("dismiss", "Alarm wyłączony przez: "+u.Name+".", nil, u.ID)
		return err
	})
}

func (a *app) guardReset(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		if err := g.setStatus("idle", 0); err != nil {
			return err
		}
		for _, q := range []string{"UPDATE guard_devices SET connected=0", "DELETE FROM guard_log"} {
			if _, err := g.tx.Exec(q); err != nil {
				return err
			}
		}
		_, err := g.log("reset", "Symulacja wyzerowana przez: "+u.Name+".", nil, u.ID)
		return err
	})
}

func (a *app) patchGuard(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Delay *int }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Delay == nil || *in.Delay < 10 || *in.Delay > 60 {
		return nil, bad("Czas odliczania musi mieć od 10 do 60 sekund.")
	}
	return nil, a.setSetting("guard_delay", strconv.Itoa(*in.Delay))
}

func (a *app) addGuardDevice(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in struct{ Name string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	name := clip(in.Name, 40)
	if len([]rune(name)) < 2 {
		return nil, bad("Nazwa urządzenia powinna mieć od 2 do 40 znaków.")
	}
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		res, err := g.tx.Exec("INSERT INTO guard_devices(name) VALUES(?)", name)
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err == nil {
			_, err = g.log("device", "Nowe urządzenie gościa: "+name+".", id, u.ID)
		}
		return err
	})
}

func (a *app) deleteGuardDevice(w http.ResponseWriter, r *http.Request, u *user) (any, error) {
	return nil, a.guardUpdate(r.Context(), func(g *guardRun) error {
		var name string
		var demo bool
		err := g.tx.QueryRow("SELECT name,demo FROM guard_devices WHERE id=? AND user_id IS NULL", pathID(r)).Scan(&name, &demo)
		if err == sql.ErrNoRows {
			return userErr{404, "Nie ma takiego urządzenia gościa."}
		}
		if err != nil {
			return err
		}
		if _, err := g.tx.Exec("DELETE FROM guard_devices WHERE id=?", pathID(r)); err != nil {
			return err
		}
		_, err = g.tx.Exec("INSERT INTO guard_log(kind,text,created,user_id,demo) VALUES('device',?,?,?,?)",
			"Usunięto urządzenie gościa: "+name+".", g.now.Unix(), u.ID, demo)
		return err
	})
}
