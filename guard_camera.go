package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"io"
	"log"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

const guardCameraSchema = `
CREATE TABLE IF NOT EXISTS guard_incidents(
 id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL, opened_at INTEGER NOT NULL,
 deadline INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', clip BLOB, last_analysis INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS guard_one_episode ON guard_incidents((1)) WHERE status IN ('verify','warning');
CREATE TABLE IF NOT EXISTS guard_presence(
 user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, source TEXT NOT NULL,
 observed_at INTEGER NOT NULL, inside INTEGER NOT NULL, PRIMARY KEY(user_id,source));
`

type cameraROI struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}
type cameraSettings struct {
	ROI     cameraROI `json:"roi"`
	Enabled bool      `json:"enabled"`
}
type cameraFrame struct {
	at   time.Time
	jpeg []byte
}
type guardCamera struct {
	sync.Mutex
	baseline        [64]int
	reference       int
	initialized     bool
	changed, stable int
	open            bool
	frames          []cameraFrame
	last            time.Time
	size            int
}
type guardIncident struct {
	ID           int64  `json:"id"`
	Status       string `json:"status"`
	Opened       int64  `json:"opened_at"`
	Deadline     int64  `json:"deadline"`
	Reason       string `json:"reason"`
	HasClip      bool   `json:"has_clip"`
	LastAnalysis int64  `json:"-"`
}

func (a *app) cameraSettings() cameraSettings {
	out := cameraSettings{ROI: cameraROI{X: .3, Y: .15, Width: .4, Height: .7}}
	_ = json.Unmarshal([]byte(a.setting("guard_camera")), &out)
	return out
}

func (a *app) readCameraSettings(_ http.ResponseWriter, _ *http.Request, _ *user) (any, error) {
	return a.cameraSettings(), nil
}

func (a *app) setCameraSettings(_ http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	var in cameraSettings
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	roi := in.ROI
	if roi.X < 0 || roi.Y < 0 || roi.Width < .05 || roi.Height < .05 || roi.X+roi.Width > 1 || roi.Y+roi.Height > 1 {
		return nil, bad("Zaznacz obszar drzwi w granicach obrazu.")
	}
	data, _ := json.Marshal(in)
	a.camera.Lock()
	defer a.camera.Unlock()
	if err := a.setSetting("guard_camera", string(data)); err != nil {
		return nil, err
	}
	a.camera.initialized = false
	a.camera.changed, a.camera.stable = 0, 0
	a.camera.open = false
	a.camera.frames = nil
	a.camera.size = 0
	return in, nil
}

func luma(img image.Image, x, y int) int {
	r, g, b, _ := img.At(x, y).RGBA()
	return int((299*r + 587*g + 114*b) / 256000)
}

func (c *guardCamera) observe(img image.Image, roi cameraROI) bool {
	bounds := img.Bounds()
	point := func(x, y float64) int {
		return luma(img, bounds.Min.X+min(bounds.Dx()-1, int(x*float64(bounds.Dx()))), bounds.Min.Y+min(bounds.Dy()-1, int(y*float64(bounds.Dy()))))
	}
	var samples [64]int
	for i := range samples {
		samples[i] = point(roi.X+(float64(i%8)+.5)*roi.Width/8, roi.Y+(float64(i/8)+.5)*roi.Height/8)
	}
	reference := 0
	n := 0
	for _, y := range []float64{.1, .5, .9} {
		for _, x := range []float64{.1, .5, .9} {
			if x < roi.X || x > roi.X+roi.Width || y < roi.Y || y > roi.Y+roi.Height {
				reference += point(x, y)
				n++
			}
		}
	}
	if n > 0 {
		reference /= n
	}
	if !c.initialized {
		c.baseline, c.reference, c.initialized = samples, reference, true
		return false
	}
	moved := 0
	for i, v := range samples {
		delta := v - c.baseline[i] - (reference - c.reference)
		if delta > 28 || delta < -28 {
			moved++
		}
	}
	if moved >= 20 {
		c.changed++
		c.stable = 0
	} else if moved < 10 {
		c.changed = 0
		c.stable++
		if c.stable >= 5 {
			c.open = false
			c.baseline, c.reference = samples, reference
		}
	} else {
		c.changed, c.stable = 0, 0
	}
	if c.open || c.changed < 3 {
		return false
	}
	c.open = true
	return true
}

func (a *app) cameraFrame(w http.ResponseWriter, r *http.Request, _ *user) (any, error) {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "image/jpeg") {
		return nil, userErr{415, "Oczekiwano klatki JPEG."}
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 300<<10))
	if err != nil {
		return nil, userErr{413, "Klatka przekracza 300 KiB."}
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 32 || cfg.Height < 32 || cfg.Width > 1280 || cfg.Height > 720 {
		return nil, bad("Niepoprawna rozdzielczość klatki JPEG.")
	}
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, bad("Niepoprawna klatka JPEG.")
	}
	now := a.now()
	camera := &a.camera
	camera.Lock()
	settings := a.cameraSettings()
	if !settings.Enabled {
		camera.Unlock()
		return nil, userErr{409, "Kamera jest wyłączona."}
	}
	if now.Sub(camera.last) < 85*time.Millisecond {
		camera.Unlock()
		return map[string]bool{"ok": true}, nil
	}
	camera.last = now
	for len(camera.frames) > 0 && (camera.frames[0].at.Before(now.Add(-2*time.Minute)) || camera.size+len(data) > 24<<20) {
		camera.size -= len(camera.frames[0].jpeg)
		camera.frames[0] = cameraFrame{}
		camera.frames = camera.frames[1:]
	}
	camera.frames = append(camera.frames, cameraFrame{now, data})
	camera.size += len(data)
	opened := camera.observe(img, settings.ROI)
	camera.Unlock()
	if opened {
		if _, err := a.openCameraIncident(); err != nil {
			return nil, err
		}
	}
	return map[string]bool{"ok": true}, nil
}

func (a *app) openCameraIncident() (int64, error) {
	now := a.now().Unix()
	res, err := a.db.Exec("INSERT OR IGNORE INTO guard_incidents(status,opened_at,deadline) VALUES('verify',?,?)", now, now+30)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return 0, nil
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	a.guardCameraEvent(guardIncident{ID: id, Status: "verify", Opened: now, Deadline: now + 30})
	return id, nil
}

func (a *app) guardCameraEvent(in guardIncident) {
	a.domofon.broadcast(map[string]any{"type": "guard." + in.Status, "incident_id": in.ID, "status": in.Status, "deadline": in.Deadline, "reason": in.Reason}, 0)
}

func (a *app) getGuardIncidents(_ http.ResponseWriter, _ *http.Request, _ *user) (any, error) {
	rows, err := a.rows("SELECT id,status,opened_at,deadline,reason,clip IS NOT NULL has_clip FROM guard_incidents ORDER BY id DESC LIMIT 20")
	if err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []map[string]any{}
	}
	for _, r := range rows {
		r["has_clip"] = dbInt(r["has_clip"]) != 0
	}
	return map[string]any{"incidents": rows}, nil
}

func (a *app) guardClip(w http.ResponseWriter, r *http.Request) {
	if _, err := a.auth(r); err != nil {
		reply(w, nil, err)
		return
	}
	var clip []byte
	err := a.db.QueryRow("SELECT clip FROM guard_incidents WHERE id=? AND opened_at>?", pathID(r), a.now().Add(-24*time.Hour).Unix()).Scan(&clip)
	if errors.Is(err, sql.ErrNoRows) || err == nil && len(clip) == 0 {
		reply(w, nil, userErr{404, "Brak klipu."})
		return
	}
	if err != nil {
		reply(w, nil, err)
		return
	}
	w.Header().Set("Content-Type", "video/mp4")
	w.Header().Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, "incydent.mp4", time.Time{}, bytes.NewReader(clip))
}

func (a *app) confirmCameraIncident(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
	in := guardIncident{ID: pathID(r)}
	err := a.db.QueryRow("SELECT status,opened_at,deadline FROM guard_incidents WHERE id=?", in.ID).Scan(&in.Status, &in.Opened, &in.Deadline)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, userErr{404, "Brak incydentu."}
	}
	if err != nil {
		return nil, err
	}
	if in.Status == "cleared" {
		return map[string]bool{"ok": true}, nil
	}
	if in.Opened < a.now().Add(-15*time.Minute).Unix() {
		return nil, bad("Incydent jest już zakończony.")
	}
	if err = a.guardTransition(in, "cleared", "Potwierdził domownik "+u.Name, 0); err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

type guardObservation struct {
	Inside   bool
	Observed int64 `json:"observed_at"`
	Accuracy float64
	Source   string
	UserID   int64 `json:"user_id"`
}

func (a *app) guardGPS(_ http.ResponseWriter, r *http.Request, u *user) (any, error) {
	var in guardObservation
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Source == "gps-demo" && env("GUARD_DEMO", "") == "1" {
		return a.saveGuardPresence(u.ID, in)
	}
	if in.Source != "gps" || in.Accuracy <= 0 || in.Accuracy > 100 {
		return nil, bad("Brak aktualnego potwierdzenia GPS o właściwej dokładności.")
	}
	return a.saveGuardPresence(u.ID, in)
}

func (a *app) guardRouter(w http.ResponseWriter, r *http.Request) {
	if !agentSecret(bearer(r), env("GUARD_ROUTER_TOKEN", "")) {
		reply(w, nil, userErr{401, "Brak autoryzacji kontrolera."})
		return
	}
	var in guardObservation
	if err := decode(r, &in); err != nil {
		reply(w, nil, err)
		return
	}
	if in.Source != "wifi" || in.UserID <= 0 {
		reply(w, nil, bad("Wymagany użytkownik i źródło Wi-Fi."))
		return
	}
	result, err := a.saveGuardPresence(in.UserID, in)
	reply(w, result, err)
}

func (a *app) saveGuardPresence(id int64, in guardObservation) (any, error) {
	now := a.now().Unix()
	if in.Observed < now-60 || in.Observed > now+5 {
		return nil, bad("Obserwacja lokalizacji wygasła.")
	}
	_, err := a.db.Exec(`INSERT INTO guard_presence(user_id,source,observed_at,inside) VALUES(?,?,?,?)
 ON CONFLICT(user_id,source) DO UPDATE SET observed_at=excluded.observed_at,inside=excluded.inside
 WHERE excluded.observed_at>guard_presence.observed_at`, id, in.Source, min(now, in.Observed), in.Inside)
	return map[string]bool{"ok": true}, err
}

func (a *app) cameraHome() (string, error) {
	var source string
	err := a.db.QueryRow("SELECT source FROM guard_presence WHERE inside=1 AND observed_at>=? ORDER BY observed_at DESC LIMIT 1", a.now().Add(-45*time.Second).Unix()).Scan(&source)
	if err == nil {
		return source, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if env("GUARD_DEMO", "") == "1" {
		var yes bool
		err = a.db.QueryRow("SELECT EXISTS(SELECT 1 FROM guard_devices WHERE user_id IS NOT NULL AND connected=1)").Scan(&yes)
		if yes {
			return "wifi-demo", err
		}
		if err != nil {
			return "", err
		}
	}
	return "", nil
}

func (a *app) guardTransition(in guardIncident, status, reason string, deadline int64) error {
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec("UPDATE guard_incidents SET status=?,reason=?,deadline=? WHERE id=? AND status=?", status, reason, deadline, in.ID, in.Status)
	if err != nil {
		return err
	}
	if count, _ := res.RowsAffected(); count == 0 {
		return nil
	}
	if status == "alarm" {
		data, _ := json.Marshal(map[string]any{"incident_id": in.ID, "reason": reason})
		now := time.Now().Unix()
		if _, err = tx.Exec("INSERT INTO house_events(type,payload,created,ready) VALUES('guard.alarm',?,?,?)", string(data), now, now); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	in.Status, in.Reason, in.Deadline = status, reason, deadline
	a.guardCameraEvent(in)
	if status == "alarm" {
		a.notifyWithExpo(0, "guard-camera:"+strconv.FormatInt(in.ID, 10), "Strażnik: alarm", reason, "guard", in.ID)
	}
	return nil
}

func (a *app) guardCameraLoop(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	defer a.cameraAnalysis.Wait()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := a.guardCameraTick(ctx); err != nil && ctx.Err() == nil {
				log.Printf("kamera Strażnika: %v", err)
			}
		}
	}
}

func (a *app) guardCameraTick(ctx context.Context) error {
	var in guardIncident
	err := a.db.QueryRow("SELECT id,status,opened_at,deadline,reason,last_analysis FROM guard_incidents WHERE status IN ('verify','warning') ORDER BY id DESC LIMIT 1").Scan(&in.ID, &in.Status, &in.Opened, &in.Deadline, &in.Reason, &in.LastAnalysis)
	if errors.Is(err, sql.ErrNoRows) {
		_, err = a.db.Exec("UPDATE guard_incidents SET clip=NULL WHERE clip IS NOT NULL AND opened_at<?", a.now().Add(-24*time.Hour).Unix())
		return err
	}
	if err != nil {
		return err
	}
	source, err := a.cameraHome()
	if err != nil {
		return err
	}
	if source != "" {
		return a.guardTransition(in, "cleared", "Potwierdzono obecność telefonu ("+source+")", 0)
	}
	now := a.now().Unix()
	if in.Status == "verify" {
		if now < in.Deadline-5 {
			return nil
		}
		if now < in.Deadline {
			a.scheduleCameraAnalysis(ctx, in)
			return nil
		}
		reason := in.Reason
		if reason == "" {
			reason = "Brak telefonu. Weryfikacja gestu niedostępna."
		}
		return a.guardTransition(in, "warning", reason, now+10)
	}
	if now < in.Deadline {
		if now >= in.Deadline-5 {
			a.scheduleCameraAnalysis(ctx, in)
		}
		return nil
	}
	reason := "Brak potwierdzonej obecności telefonu."
	if strings.Contains(in.Reason, "niedostępna") {
		reason += " Weryfikacja gestu niedostępna."
	}
	return a.guardTransition(in, "alarm", reason, 0)
}

func (a *app) scheduleCameraAnalysis(ctx context.Context, in guardIncident) {
	now := a.now().Unix()
	if now-in.LastAnalysis < 5 || !a.cameraAnalyzing.CompareAndSwap(false, true) {
		return
	}
	if _, err := a.db.Exec("UPDATE guard_incidents SET last_analysis=? WHERE id=?", now, in.ID); err != nil {
		a.cameraAnalyzing.Store(false)
		return
	}
	a.cameraAnalysis.Go(func() {
		defer a.cameraAnalyzing.Store(false)
		a.analyzeCameraIncident(ctx, in)
	})
}

func (a *app) analyzeCameraIncident(ctx context.Context, in guardIncident) {
	firstFrame := in.Opened - 2
	if in.Status == "warning" {
		firstFrame = in.Deadline - 11
	}
	a.camera.Lock()
	frames := make([]cameraFrame, 0, len(a.camera.frames))
	for _, f := range a.camera.frames {
		if f.at.Unix() >= firstFrame {
			frames = append(frames, f)
		}
	}
	a.camera.Unlock()
	reason := "Brak telefonu. Weryfikacja gestu niedostępna."
	var result struct {
		Waved      bool
		Confidence float64
		Timestamp  float64 `json:"timestamp_sec"`
	}
	if len(frames) >= 5 {
		var images bytes.Buffer
		for _, f := range frames {
			images.Write(f.jpeg)
		}
		elapsed := frames[len(frames)-1].at.Sub(frames[0].at).Seconds()
		fps := "8"
		if elapsed > 0 {
			fps = strconv.FormatFloat(min(12, max(2, float64(len(frames)-1)/elapsed)), 'f', 2, 64)
		}
		encodeCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		command := exec.CommandContext(encodeCtx, "ffmpeg", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", fps, "-i", "pipe:0", "-vf", "scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2", "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1")
		command.Stdin = &images
		clip, err := command.Output()
		cancel()
		if err != nil {
			log.Printf("kamera Strażnika: kodowanie MP4 incydentu %d: %v", in.ID, err)
		}
		if err == nil && len(clip) > 0 && len(clip) <= 12<<20 {
			if in.Status == "warning" {
				_, _ = a.db.Exec("UPDATE guard_incidents SET clip=? WHERE id=? AND clip IS NULL", clip, in.ID)
			} else {
				_, _ = a.db.Exec("UPDATE guard_incidents SET clip=? WHERE id=?", clip, in.ID)
			}
			_, _ = a.db.Exec("UPDATE guard_incidents SET clip=NULL WHERE clip IS NOT NULL AND id NOT IN (SELECT id FROM guard_incidents WHERE clip IS NOT NULL ORDER BY id DESC LIMIT 20)")
			detectCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			defer cancel()
			req, err := http.NewRequestWithContext(detectCtx, "POST", strings.TrimRight(env("WAVE_URL", "http://127.0.0.1:18767"), "/")+"/detect", bytes.NewReader(clip))
			if err == nil {
				req.Header.Set("Content-Type", "video/mp4")
				resp, err := http.DefaultClient.Do(req)
				if err == nil {
					if resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&result) == nil {
						reason = "Brak telefonu. Nie potwierdzono gestu."
					}
					resp.Body.Close()
				}
			}
		}
	}
	if result.Waved && result.Confidence > 0 && result.Timestamp >= 0 {
		if env("GUARD_DEMO", "") == "1" {
			var status string
			if err := a.db.QueryRow("SELECT status FROM guard_incidents WHERE id=?", in.ID).Scan(&status); err == nil && (status == "verify" || status == "warning") {
				in.Status = status
				if err = a.guardTransition(in, "cleared", "Wykryto gest (demo)", 0); err == nil {
					return
				}
			}
		}
		reason = "Wykryto gest. Potwierdź w aplikacji."
	}
	_, _ = a.db.Exec("UPDATE guard_incidents SET reason=? WHERE id=? AND status IN ('verify','warning')", reason, in.ID)
}
