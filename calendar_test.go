package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	ical "github.com/aanelson/iCalendar"
)

func testCalendarApp(t *testing.T, wall string) *app {
	t.Helper()
	loc, err := time.LoadLocation("Europe/Warsaw")
	if err != nil {
		t.Fatal(err)
	}
	now, err := time.ParseInLocation("2006-01-02 15:04", wall, loc)
	if err != nil {
		t.Fatal(err)
	}
	db, err := openDB(filepath.Join(t.TempDir(), "domownik.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.SetMaxOpenConns(1)
	a := &app{db: db, loc: loc, now: func() time.Time { return now }}
	execTestSQL(t, a, "INSERT INTO users(id,name,color,demo) VALUES(1,'Ola','x',0),(2,'Żaneta','x',0),(3,'Demo','x',1)")
	return a
}

func execTestSQL(t *testing.T, a *app, query string, args ...any) {
	t.Helper()
	if _, err := a.db.Exec(query, args...); err != nil {
		t.Fatal(err)
	}
}

func TestSafeClient(t *testing.T) {
	for _, ip := range []string{
		"0.0.0.0", "127.0.0.2", "10.0.0.1", "172.20.1.1", "192.168.1.1", "169.254.169.254",
		"224.0.0.1", "100.64.0.0", "100.127.255.255", "::", "::1", "fc00::1", "fe80::1",
		"ff02::1", "::ffff:127.0.0.1", "::ffff:100.64.1.2", "64:ff9b::a00:1", "2002:7f00:1::",
	} {
		address := fmt.Sprintf("%s:443", ip)
		if strings.Contains(ip, ":") {
			address = fmt.Sprintf("[%s]:443", ip)
		}
		if err := publicDialAddress(address); err == nil {
			t.Errorf("dopuszczono %s", address)
		}
	}
	for _, address := range []string{"1.1.1.1:443", "100.128.0.0:443", "[2606:4700:4700::1111]:443", "[::ffff:8.8.8.8]:443"} {
		if err := publicDialAddress(address); err != nil {
			t.Errorf("%s: %v", address, err)
		}
	}
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:1")
	client := safeClient()
	for _, target := range []string{"https://127.0.0.1/", "https://localhost/", "https://[::1]/", "http://1.1.1.1/", "https://1.1.1.1:444/"} {
		_, err := client.Get(target)
		if !errors.Is(err, errCalendarAddress) {
			t.Errorf("%s: %v", target, err)
		}
	}
	if client.Timeout != 15*time.Second {
		t.Fatalf("timeout: %v", client.Timeout)
	}
	req := &http.Request{URL: &url.URL{Scheme: "https", Host: "example.org"}, Header: http.Header{"Referer": {"https://example.com/secret"}}}
	via := []*http.Request{{URL: &url.URL{Scheme: "https", Host: "example.com"}}}
	if err := client.CheckRedirect(req, via); err != nil || req.Header.Get("Referer") != "" {
		t.Fatalf("pierwsze przekierowanie: %v, %v", err, req.Header)
	}
	via = append(via, req, req)
	if err := client.CheckRedirect(req, via); err != nil {
		t.Fatalf("trzecie przekierowanie: %v", err)
	}
	if err := client.CheckRedirect(req, append(via, req)); err == nil {
		t.Fatal("dopuszczono czwarte przekierowanie")
	}
	req.URL.Scheme = "http"
	if !errors.Is(client.CheckRedirect(req, via), errCalendarAddress) {
		t.Fatal("dopuszczono przekierowanie na HTTP")
	}
}

func testICS(events string) string {
	return "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Test//PL\n" + events + "END:VCALENDAR\n"
}

func TestImportICS(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	input := testICS(`BEGIN:VEVENT
UID:seria
SUMMARY:Zajęcia
DTSTART;TZID=Europe/Warsaw:20260327T090000
DTEND;TZID=Europe/Warsaw:20260327T100000
RRULE:FREQ=DAILY;COUNT=6
EXDATE:20260328T080000Z
END:VEVENT
BEGIN:VEVENT
UID:seria
RECURRENCE-ID:20260330T070000Z
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:seria
RECURRENCE-ID;TZID=Europe/Warsaw:20260331T090000
DTSTART:20260331T130000
DTEND:20260331T140000
SUMMARY:Przeniesione
END:VEVENT
BEGIN:VEVENT
UID:all-day
DTSTART;VALUE=DATE:20260327
END:VEVENT
BEGIN:VEVENT
UID:free
DTSTART:20260327T120000Z
DTEND:20260327T130000Z
TRANSP:TRANSPARENT
END:VEVENT
BEGIN:VEVENT
UID:cancelled
STATUS:CANCELLED
DTSTART:20260327T120000Z
DTEND:20260327T130000Z
END:VEVENT
`)
	n, err := a.importICS(1, strings.NewReader(input), "file:")
	if err != nil || n != 4 {
		t.Fatalf("import: %d, %v", n, err)
	}
	rows, err := a.rows("SELECT id,uid,title,start,end FROM events ORDER BY start")
	if err != nil || len(rows) != 4 {
		t.Fatalf("odczyt: %v, %v", rows, err)
	}
	wantUTC := []string{"2026-03-27T08:00:00Z", "2026-03-29T07:00:00Z", "2026-03-31T11:00:00Z", "2026-04-01T07:00:00Z"}
	for i, row := range rows {
		if got := time.Unix(row["start"].(int64), 0).UTC().Format(time.RFC3339); got != wantUTC[i] || row["uid"] != "file:seria" || row["end"].(int64)-row["start"].(int64) != 3600 {
			t.Errorf("wystąpienie %d: %s (%v)", i, got, row)
		}
	}
	if rows[2]["title"] != "Przeniesione" {
		t.Fatalf("tytuł wyjątku: %v", rows[2])
	}
	execTestSQL(t, a, "UPDATE events SET hidden=1 WHERE id=?", rows[0]["id"])
	execTestSQL(t, a, "INSERT INTO events(user_id,title,start,end,source,uid) VALUES(1,'link',1,2,'ics','url:seria')")
	if n, err := a.importICS(1, strings.NewReader(input), "file:"); err != nil || n != 3 {
		t.Fatalf("ponowny import: %d, %v", n, err)
	}
	problems := []string{
		strings.Replace(input, "END:VEVENT\nEND:VCALENDAR", "END:VCALENDAR", 1),
		strings.Replace(input, "FREQ=DAILY;COUNT=6", "FREQ=SECONDLY", 1),
		strings.Replace(input, "FREQ=DAILY;COUNT=6", "FREQ=BAD", 1),
		input + strings.Repeat(" ", maxICSBytes),
	}
	for _, malformed := range problems {
		if _, err := a.importICS(1, strings.NewReader(malformed), "file:"); err == nil {
			t.Fatal("zaakceptowano uszkodzony lub zbyt kosztowny kalendarz")
		}
	}
	var total, hidden int
	if err := a.db.QueryRow("SELECT count(*),sum(hidden) FROM events").Scan(&total, &hidden); err != nil || total != 5 || hidden != 1 {
		t.Fatalf("po ponownym imporcie i błędach: %d w tym %d ukrytych, %v", total, hidden, err)
	}
}

func TestICSCountLimit(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	var events strings.Builder
	for i := 0; i <= maxICSEvents; i++ {
		fmt.Fprintf(&events, "BEGIN:VEVENT\nUID:%d\nDTSTART:20260327T090000Z\nDURATION:PT1H\nEND:VEVENT\n", i)
	}
	_, err := a.importICS(1, strings.NewReader(testICS(events.String())), "file:")
	if !errors.Is(err, errICSCount) {
		t.Fatalf("limit zdarzeń: %v", err)
	}
}

func TestSyncICSRedactsLink(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "UPDATE users SET ics_url=? WHERE id=1", "webcal://127.0.0.1/private?token=sekretny")
	err := a.syncICS(1)
	if err == nil || strings.Contains(err.Error(), "sekretny") {
		t.Fatalf("błąd klienta: %v", err)
	}
	var at int64
	var message string
	if err := a.db.QueryRow("SELECT ics_at,ics_error FROM users WHERE id=1").Scan(&at, &message); err != nil {
		t.Fatal(err)
	}
	if at != a.now().Unix() || message != err.Error() {
		t.Fatalf("zapis błędu: %d, %q", at, message)
	}
}

func TestWriteFeed(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	start := a.now().Unix()
	title := strings.Repeat("żółć", 30) + ", przecinek; średnik\\ukośnik\nNowa linia"
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,source,uid,hidden) VALUES
		(1,?,?,?,'ics','file:wlasny',0),(2,'Sekret',?,?,'ics','file:cudzy',0),
		(2,'Ukryte',?,?,'manual','',1),(2,'Dalekie',?,?,'manual','',0)`,
		title, start, start+3600, start, start+3600, start, start+3600, start+70*86400, start+71*86400)
	var b bytes.Buffer
	if err := a.writeFeed(&b, 1); err != nil {
		t.Fatal(err)
	}
	data := b.String()
	for _, line := range strings.Split(data, "\r\n") {
		if len(line) > 75 || !utf8.ValidString(line) || strings.ContainsAny(line, "\r\n") {
			t.Fatalf("niepoprawna linia %q", line)
		}
	}
	if !strings.HasSuffix(data, "\r\n") || !strings.Contains(data, "REFRESH-INTERVAL;VALUE=DURATION:PT30M\r\n") {
		t.Fatal(data)
	}
	cal, err := ical.Parse(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"Ola: " + title, "Żaneta: Zajęte"}
	var uids []string
	for event := range cal.Events() {
		if len(uids) >= len(want) || event.Summary() != want[len(uids)] {
			t.Fatalf("tytuł: %q", event.Summary())
		}
		uids = append(uids, event.UID())
	}
	if len(uids) != 2 || uids[0] == uids[1] {
		t.Fatalf("UID: %v", uids)
	}
	execTestSQL(t, a, "UPDATE events SET id=id+100")
	b.Reset()
	if err := a.writeFeed(&b, 1); err != nil {
		t.Fatal(err)
	}
	for _, uid := range uids {
		if !strings.Contains(strings.ReplaceAll(b.String(), "\r\n ", ""), uid) {
			t.Errorf("niestabilny UID: %s", uid)
		}
	}
}

func TestFloatingRecurringTimeAcrossDST(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	input := testICS(`BEGIN:VEVENT
UID:floating
DTSTART:20260328T023000
DURATION:PT1H
RRULE:FREQ=DAILY;COUNT=3
END:VEVENT
`)
	events, err := a.readICS(strings.NewReader(input))
	if err != nil || len(events) != 3 {
		t.Fatalf("seria w czasie lokalnym: %v, %v", events, err)
	}
	for i, want := range []string{"2026-03-28T01:30:00Z", "2026-03-29T01:30:00Z", "2026-03-30T00:30:00Z"} {
		if got := time.Unix(events[i].start, 0).UTC().Format(time.RFC3339); got != want {
			t.Errorf("wystąpienie %d: %s, oczekiwano %s", i, got, want)
		}
	}
}

func TestICSRangeChangesFutureAndPreservesExceptions(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	input := testICS(`BEGIN:VEVENT
UID:range
DTSTART;TZID=Europe/Warsaw:20260327T230000
DURATION:PT1H
RRULE:FREQ=DAILY;COUNT=7
EXDATE;TZID=Europe/Warsaw:20260330T230000
SUMMARY:Pierwotne
END:VEVENT
BEGIN:VEVENT
UID:range
RECURRENCE-ID;TZID=Europe/Warsaw;RANGE=THISANDFUTURE:20260328T230000
DTSTART;TZID=Europe/Warsaw:20260329T000000
DTEND;TZID=Europe/Warsaw:20260329T013000
SUMMARY:Nowe
END:VEVENT
BEGIN:VEVENT
UID:range
RECURRENCE-ID;TZID=Europe/Warsaw:20260331T230000
DTSTART;TZID=Europe/Warsaw:20260331T180000
DURATION:PT1H
SUMMARY:Wyjątek
END:VEVENT
BEGIN:VEVENT
UID:range
RECURRENCE-ID;TZID=Europe/Warsaw;RANGE=THISANDFUTURE:20260402T230000
STATUS:CANCELLED
END:VEVENT
`)
	events, err := a.readICS(strings.NewReader(input))
	if err != nil || len(events) != 5 {
		t.Fatalf("RANGE: %+v %v", events, err)
	}
	for i, want := range []string{"2026-03-27 23:00", "2026-03-29 00:00", "2026-03-30 00:00", "2026-03-31 18:00", "2026-04-02 00:00"} {
		if got := time.Unix(events[i].start, 0).In(a.loc).Format("2006-01-02 15:04"); got != want {
			t.Errorf("%d: %s zamiast %s", i, got, want)
		}
	}
	if events[2].end-events[2].start != 90*60 || events[2].title != "Nowe" || events[3].title != "Wyjątek" {
		t.Fatal(events)
	}
}

func TestICSRefreshKeepsHiddenOccurrenceAfterMove(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	const master = `BEGIN:VEVENT
UID:move
DTSTART:20260327T090000Z
DURATION:PT1H
RRULE:FREQ=DAILY;COUNT=2
END:VEVENT
`
	if n, err := a.importICS(1, strings.NewReader(testICS(master)), "file:"); n != 2 || err != nil {
		t.Fatalf("%d: %v", n, err)
	}
	execTestSQL(t, a, "UPDATE events SET hidden=1 WHERE id=2")
	override := `BEGIN:VEVENT
UID:move
RECURRENCE-ID:20260328T090000Z
DTSTART:20260328T110000Z
DURATION:PT1H
END:VEVENT
`
	if n, err := a.importICS(1, strings.NewReader(testICS(master+override)), "file:"); n != 1 || err != nil {
		t.Fatalf("%d: %v", n, err)
	}
	rows, err := a.rows("SELECT id,hidden,start,recurrence_start FROM events ORDER BY id")
	if err != nil || len(rows) != 2 || rows[1]["hidden"] != int64(1) ||
		rows[1]["start"].(int64)-rows[1]["recurrence_start"].(int64) != 7200 {
		t.Fatalf("odświeżenie: %v %v", rows, err)
	}
}

func TestFloatingDurationCrossingDST(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	input := testICS(`BEGIN:VEVENT
UID:duration
DTSTART:20260328T025000
DURATION:PT20M
RRULE:FREQ=DAILY;COUNT=3
END:VEVENT
`)
	events, err := a.readICS(strings.NewReader(input))
	if err != nil || len(events) != 3 {
		t.Fatalf("%v %v", events, err)
	}
	for _, event := range events {
		if event.end-event.start != 1200 {
			t.Fatalf("%+v", event)
		}
	}
}

func TestCalendarFetchLeavesDBAvailableAndIgnoresOldRevision(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "UPDATE users SET ics_url='https://calendar.example/test' WHERE id=1")
	fetching, release := make(chan struct{}), make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- a.syncCalendarWithFetch(1, false, func(string) ([]icsEvent, error) {
			close(fetching)
			<-release
			return []icsEvent{{uid: "old", title: "stary", start: 1, end: 2, recurrence: 1}}, nil
		})
	}()
	<-fetching
	write := make(chan error, 1)
	go func() {
		_, err := a.db.Exec("UPDATE users SET ics_revision=ics_revision+2 WHERE id=1")
		write <- err
	}()
	select {
	case err := <-write:
		if err != nil {
			close(release)
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		close(release)
		t.Fatal("pobieranie trzyma blokadę zapisu")
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM events").Scan(&count); err != nil || count != 0 {
		t.Fatalf("stara synchronizacja: %d %v", count, err)
	}
}

func TestLegacyCalendarSchemaMigratesAndKeepsHiddenRows(t *testing.T) {
	a := testCalendarApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "ALTER TABLE users DROP COLUMN ics_revision")
	execTestSQL(t, a, "ALTER TABLE events DROP COLUMN recurrence_start")
	execTestSQL(t, a, "INSERT INTO products(name,category,locked) VALUES('stary','inne',1)")
	eventAt := time.Date(2026, 3, 27, 9, 0, 0, 0, time.UTC).Unix()
	execTestSQL(t, a, "INSERT INTO events(user_id,title,start,end,source,uid,hidden) VALUES(1,'stare',?,?,'ics','file:migrate',1)", eventAt, eventAt+3600)
	var path string
	if err := a.db.QueryRow("SELECT file FROM pragma_database_list WHERE name='main'").Scan(&path); err != nil {
		t.Fatal(err)
	}
	if err := a.db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a.db = db
	input := testICS("BEGIN:VEVENT\nUID:migrate\nRECURRENCE-ID:20260327T090000Z\nDTSTART:20260327T110000Z\nDURATION:PT1H\nEND:VEVENT\n")
	if count, err := a.importICS(1, strings.NewReader(input), "file:"); count != 0 || err != nil {
		t.Fatalf("import starszej bazy: %d %v", count, err)
	}
	var locked int
	if err := db.QueryRow("SELECT locked FROM products").Scan(&locked); err != nil || locked != 0 {
		t.Fatalf("blokada bez właściciela: %d %v", locked, err)
	}
	var identity int64
	if err := db.QueryRow("SELECT recurrence_start FROM events WHERE hidden=1").Scan(&identity); err != nil || identity != eventAt {
		t.Fatalf("tożsamość wystąpienia: %d %v", identity, err)
	}
}
