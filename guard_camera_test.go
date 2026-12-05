package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"strings"
	"testing"
	"time"
)

func TestGuardROITriggersOnceAndIgnoresGlobalLight(t *testing.T) {
	var camera guardCamera
	roi := cameraROI{X: .3, Y: .15, Width: .4, Height: .7}
	mk := func(base uint8, door bool) *image.RGBA {
		img := image.NewRGBA(image.Rect(0, 0, 320, 240))
		draw.Draw(img, img.Bounds(), image.NewUniform(color.Gray{Y: base}), image.Point{}, draw.Src)
		if door {
			draw.Draw(img, image.Rect(96, 36, 224, 204), image.NewUniform(color.Gray{Y: 200}), image.Point{}, draw.Src)
		}
		return img
	}
	camera.observe(mk(30, false), roi)
	for range 5 {
		if camera.observe(mk(85, false), roi) {
			t.Fatal("lighting triggered episode")
		}
	}
	for i := range 5 {
		if got := camera.observe(mk(85, true), roi); got != (i == 2) {
			t.Fatal(i, got)
		}
	}
	for range 5 {
		camera.observe(mk(85, false), roi)
	}
	for i := range 3 {
		if got := camera.observe(mk(85, true), roi); got != (i == 2) {
			t.Fatal("rearm", i, got)
		}
	}
}

func TestGuardCameraOfflineWarningAndAlarm(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	t.Setenv("WAVE_URL", "http://127.0.0.1:1")
	initial := a.now()
	clock := initial
	a.now = func() time.Time { return clock }
	id, err := a.openCameraIncident()
	if id == 0 || err != nil {
		t.Fatal(id, err)
	}
	if repeat, err := a.openCameraIncident(); repeat != 0 || err != nil {
		t.Fatal(repeat, err)
	}
	ctx := context.Background()
	clock = initial.Add(30 * time.Second)
	if err = a.guardCameraTick(ctx); err != nil {
		t.Fatal(err)
	}
	a.cameraAnalysis.Wait()
	res := apiRequest(a, "GET", "/api/guard/incidents", "", 1)
	if res.Code != 200 || !strings.Contains(res.Body.String(), "warning") || !strings.Contains(res.Body.String(), "niedostępna") {
		t.Fatal(res.Code, res.Body)
	}
	clock = initial.Add(40 * time.Second)
	if err = a.guardCameraTick(ctx); err != nil {
		t.Fatal(err)
	}
	var status string
	if err = a.db.QueryRow("SELECT status FROM guard_incidents WHERE id=?", id).Scan(&status); err != nil || status != "alarm" {
		t.Fatal(status, err)
	}
	var alarm int
	if err = a.db.QueryRow("SELECT count(*) FROM house_events WHERE type='guard.alarm'").Scan(&alarm); err != nil || alarm != 1 {
		t.Fatal(alarm, err)
	}
}

func TestGuardCameraPresenceClears(t *testing.T) {
	for _, source := range []string{"wifi", "gps"} {
		t.Run(source, func(t *testing.T) {
			a := testAPIApp(t, "2026-03-26 12:00")
			id, err := a.openCameraIncident()
			if err != nil {
				t.Fatal(err)
			}
			if _, err = a.saveGuardPresence(1, guardObservation{Inside: true, Source: source, Observed: a.now().Unix()}); err != nil {
				t.Fatal(err)
			}
			if err = a.guardCameraTick(context.Background()); err != nil {
				t.Fatal(err)
			}
			var status string
			if err = a.db.QueryRow("SELECT status FROM guard_incidents WHERE id=?", id).Scan(&status); err != nil || status != "cleared" {
				t.Fatal(status, err)
			}
		})
	}
}

func TestGuardDemoGPSRequiresDemoMode(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	input := fmt.Sprintf(`{"inside":true,"source":"gps-demo","observed_at":%d,"accuracy":0}`, a.now().Unix())
	t.Setenv("GUARD_DEMO", "")
	if res := apiRequest(a, "POST", "/api/guard/presence", input, 1); res.Code != 400 {
		t.Fatal(res.Code, res.Body)
	}
	t.Setenv("GUARD_DEMO", "1")
	if res := apiRequest(a, "POST", "/api/guard/presence", input, 1); res.Code != 200 {
		t.Fatal(res.Code, res.Body)
	}
}
