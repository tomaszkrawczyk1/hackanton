package main

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"sort"
	"strings"

	"syscall"
	"time"
	"unicode"

	ical "github.com/aanelson/iCalendar"
	"github.com/aanelson/iCalendar/contentline"
	"github.com/aanelson/iCalendar/recur"
)

var errCalendarAddress = bad("Kalendarz musi być dostępny pod publicznym adresem HTTPS na porcie 443.")

var blockedCalendarNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("3fff::/20"),
	netip.MustParsePrefix("2002::/16"), // 6to4
}

var publicIPv6 = netip.MustParsePrefix("2000::/3")

func publicDialAddress(address string) error {
	host, port, err := net.SplitHostPort(address)
	ip, parseErr := netip.ParseAddr(host)
	if err != nil || parseErr != nil || port != "443" || ip.Zone() != "" {
		return errCalendarAddress
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !publicIPv6.Contains(ip)) {
		return errCalendarAddress
	}
	for _, block := range blockedCalendarNetworks {
		if block.Contains(ip) {
			return errCalendarAddress
		}
	}
	return nil
}

func checkPublicHTTPS(u *url.URL) error {
	if u == nil || u.Opaque != "" || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		(u.Port() != "" && u.Port() != "443") {
		return errCalendarAddress
	}
	if ip, err := netip.ParseAddr(u.Hostname()); err == nil {
		return publicDialAddress(net.JoinHostPort(ip.String(), "443"))
	}
	return nil
}

type publicHTTPTransport struct{ transport *http.Transport }

func (t publicHTTPTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if err := checkPublicHTTPS(r.URL); err != nil {
		return nil, err
	}
	return t.transport.RoundTrip(r)
}

func (t publicHTTPTransport) CloseIdleConnections() { t.transport.CloseIdleConnections() }

func safeClient() *http.Client {
	dialer := net.Dialer{
		Control: func(_, address string, _ syscall.RawConn) error {
			return publicDialAddress(address)
		},
	}
	return &http.Client{
		Transport: publicHTTPTransport{&http.Transport{
			DialContext:            dialer.DialContext,
			MaxResponseHeaderBytes: 64 << 10,
		}},
		Timeout: 15 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > 3 {
				return bad("Kalendarz przekierowuje zbyt wiele razy.")
			}
			req.Header.Del("Referer")
			if req.URL.Host != via[0].URL.Host {
				req.Header.Del("Authorization")
			}
			return checkPublicHTTPS(req.URL)
		},
	}
}

const (
	maxICSBytes  = 5 << 20
	maxICSEvents = 2000
)

var (
	errICSFormat = bad("Nie udało się odczytać kalendarza ICS.")
	errICSSize   = bad("Kalendarz przekracza limit 5 MB.")
	errICSCount  = bad("Kalendarz przekracza limit 2000 zdarzeń.")
	errICSRules  = bad("Reguły powtarzania kalendarza są zbyt rozbudowane.")
)

func calendarWindow(now time.Time) (time.Time, time.Time) {
	return now.AddDate(0, 0, -1), now.AddDate(0, 0, 60)
}

func (a *app) syncICS(userID int64) error {
	return a.syncCalendar(userID, false)
}

func (a *app) syncCalendar(userID int64, scheduled bool) error {
	return a.syncCalendarWithFetch(userID, scheduled, a.fetchICS)
}

func (a *app) syncCalendarWithFetch(userID int64, scheduled bool, fetch func(string) ([]icsEvent, error)) error {
	// Ręczna zmiana linku i synchronizacja w tle mogą dotyczyć tego samego konta.
	lock := &a.icsSyncLocks[uint64(userID)%uint64(len(a.icsSyncLocks))]
	lock.Lock()
	defer lock.Unlock()

	var raw string
	var last, revision int64
	if err := a.db.QueryRow("SELECT ics_url,ics_at,ics_revision FROM users WHERE id=?", userID).Scan(&raw, &last, &revision); err != nil {
		return err
	}
	if raw == "" || (scheduled && last != 0 && last > a.now().Add(-30*time.Minute).Unix()) {
		return nil
	}

	events, fetchErr := fetch(raw)
	message := ""
	if fetchErr != nil {
		message = fetchErr.Error()
	}
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec("UPDATE users SET ics_at=?,ics_error=? WHERE id=? AND ics_url=? AND ics_revision=?",
		a.now().Unix(), message, userID, raw, revision)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil || n == 0 {
		return err
	}
	if fetchErr == nil {
		if _, err := replaceICSEvents(tx, userID, "url:", events); err != nil {
			tx.Rollback()
			message := bad("Nie udało się zapisać zdarzeń w kalendarzu.")
			_, updateErr := a.db.Exec("UPDATE users SET ics_at=?,ics_error=? WHERE id=? AND ics_url=? AND ics_revision=?",
				a.now().Unix(), message.Error(), userID, raw, revision)
			return errors.Join(message, updateErr)
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return fetchErr
}

func (a *app) fetchICS(raw string) ([]icsEvent, error) {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(strings.ToLower(raw), "webcal://") {
		raw = "https://" + raw[len("webcal://"):]
	}
	u, err := url.Parse(raw)
	if err != nil || checkPublicHTTPS(u) != nil {
		return nil, errCalendarAddress
	}
	client := safeClient()
	defer client.CloseIdleConnections()
	resp, err := client.Get(raw)
	if err != nil {
		var safe userErr
		if errors.As(err, &safe) {
			return nil, safe
		}
		return nil, bad("Nie udało się połączyć z kalendarzem. Sprawdź link i spróbuj ponownie.")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, bad("Serwer kalendarza zwrócił kod HTTP %d.", resp.StatusCode)
	}
	return a.readICS(resp.Body)
}

type icsEvent struct {
	uid, title string
	start, end int64
	recurrence int64
}

func (a *app) readICS(r io.Reader) ([]icsEvent, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxICSBytes+1))
	if err != nil {
		return nil, bad("Nie udało się pobrać całego kalendarza.")
	}
	if len(data) > maxICSBytes {
		return nil, errICSSize
	}
	decoder := ical.NewDecoder(bytes.NewReader(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))))
	malformed := false
	decoder.Warn = func(err error) {
		if !errors.Is(err, contentline.ErrEmptyLine) {
			malformed = true
		}
	}
	cal, err := decoder.Decode()
	if err != nil {
		return nil, errICSFormat
	}
	if _, err := decoder.Decode(); err != io.EOF || malformed {
		return nil, errICSFormat
	}
	if strings.EqualFold(cal.Method(), "CANCEL") {
		// Wiadomość iTIP może odwoływać wyłącznie część kalendarza.
		// Import podmienia cały zestaw, więc wymaga pełnego kalendarza.
		return nil, errICSFormat
	}
	from, to := calendarWindow(a.now().In(a.loc))
	ranges, expandFrom, expandTo, err := rangeOverrides(cal, from, to)
	if err != nil {
		return nil, err
	}
	if err := boundICSRecurrence(cal, expandFrom, expandTo); err != nil {
		return nil, err
	}
	expander := ical.Expander{Floating: a.loc}
	events := make([]icsEvent, 0)
	type occurrenceKey struct {
		uid   string
		start int64
	}
	seen := make(map[occurrenceKey]struct{})
	periods := map[*ical.Component]map[int64]bool{}
	for occ, err := range expander.Occurrences(cal, expandFrom, expandTo) {
		if err != nil {
			return nil, errICSFormat
		}
		event := ical.Event{Item: ical.Item{Component: occ.Component}}
		start, end := occ.Start.In(a.loc).Unix(), occ.End.In(a.loc).Unix()
		recurrence := occ.RecurrenceID.In(a.loc).Unix()
		if occ.Start.IsDate {
			continue
		}
		if occ.Start.Floating() && event.Get("DURATION") != nil {
			explicit, ok := periods[event.Component]
			if !ok {
				explicit = map[int64]bool{}
				for prop := range event.Props.All("RDATE") {
					if !strings.EqualFold(prop.Params.Get("VALUE"), "PERIOD") {
						continue
					}
					values, err := prop.Periods(cal)
					if err != nil {
						return nil, errICSFormat
					}
					for _, value := range values {
						explicit[value.Start.In(a.loc).Unix()] = true
					}
				}
				periods[event.Component] = explicit
			}
			if !explicit[start] {
				end = floatingOccurrenceEnd(event, occ.Start, a.loc, end)
			}
		}
		skip := event.Transparent() || event.Status() == "CANCELLED"
		title := event.Summary()
		if event.Get("RECURRENCE-ID") == nil {
			changes := ranges[event.UID()]
			index := sort.Search(len(changes), func(i int) bool { return changes[i].at > recurrence })
			if index > 0 {
				change := changes[index-1]
				start += change.shift
				end = start + change.duration
				skip = skip || change.skip
				if change.title != "" {
					title = change.title
				}
			}
		}
		if skip || end < start || (end <= from.Unix() && start < from.Unix()) || start >= to.Unix() {
			continue
		}
		key := occurrenceKey{event.UID(), recurrence}
		if _, ok := seen[key]; ok {
			continue
		}
		if len(events) >= maxICSEvents {
			return nil, errICSCount
		}
		seen[key] = struct{}{}
		if title = clip(title, 200); title == "" {
			title = "Zajęte"
		}
		events = append(events, icsEvent{key.uid, title, start, end, recurrence})
	}
	sort.SliceStable(events, func(i, j int) bool { return events[i].start < events[j].start })
	return events, nil
}

// RANGE nakłada zmianę na oryginalne identyfikatory serii, zachowując EXDATE
// i niezależne wyjątki. Poszerzamy okno o zdarzenia przesuwane do jego środka.
type rangeOverride struct {
	at, shift, duration int64
	title               string
	skip                bool
}

func rangeOverrides(cal *ical.Calendar, from, to time.Time) (map[string][]rangeOverride, time.Time, time.Time, error) {
	type key struct {
		uid string
		at  int64
	}
	best := map[key]ical.Event{}
	loc := from.Location()
	for event := range cal.Events() {
		rid, override, err := event.RecurrenceID()
		if err != nil {
			return nil, from, to, errICSFormat
		}
		if !override {
			continue
		}
		k := key{event.UID(), rid.In(loc).Unix()}
		if prev, ok := best[k]; !ok || event.Sequence() >= prev.Sequence() {
			best[k] = event
		}
		value := event.Get("RECURRENCE-ID").Params.Get("RANGE")
		if value != "" && !strings.EqualFold(value, "THISANDFUTURE") {
			return nil, from, to, errICSFormat
		}
	}
	ranges := map[string][]rangeOverride{}
	lo, hi := from.Add(-2*time.Hour).Unix(), to.Add(2*time.Hour).Unix()
	for k, event := range best {
		if event.Get("RECURRENCE-ID").Params.Get("RANGE") == "" {
			continue
		}
		rid, _, _ := event.RecurrenceID()
		if rid.IsDate {
			continue
		}
		change := rangeOverride{at: k.at, title: event.Summary(), skip: event.Transparent() || event.Status() == "CANCELLED"}
		if !change.skip {
			start, err := event.Start()
			if err != nil || start.IsDate {
				return nil, from, to, errICSFormat
			}
			end, err := event.End()
			if err != nil {
				return nil, from, to, errICSFormat
			}
			s := start.In(loc).Unix()
			e := end.In(loc).Unix()
			if start.Floating() && event.Get("DURATION") != nil {
				e = floatingOccurrenceEnd(event, start, loc, e)
			}
			change.shift, change.duration = s-k.at, e-s
			if change.duration < 0 {
				return nil, from, to, errICSFormat
			}
			lo = min(lo, from.Unix()-change.shift-change.duration)
			hi = max(hi, to.Unix()-change.shift)
		}
		ranges[k.uid] = append(ranges[k.uid], change)
	}
	for _, changes := range ranges {
		sort.Slice(changes, func(i, j int) bool { return changes[i].at < changes[j].at })
	}
	return ranges, time.Unix(lo, 0).In(loc), time.Unix(hi, 0).In(loc), nil
}

func floatingOccurrenceEnd(event ical.Event, start ical.DateTime, loc *time.Location, fallback int64) int64 {
	d, err := event.Duration()
	if err != nil || d.Negative {
		return fallback
	}
	day := start.Add(ical.Duration{Weeks: d.Weeks, Days: d.Days})
	return day.In(loc).Add(time.Duration(d.Hours)*time.Hour + time.Duration(d.Minutes)*time.Minute + time.Duration(d.Seconds)*time.Second).Unix()
}

func boundICSRecurrence(cal *ical.Calendar, from, to time.Time) error {
	// Szacujemy pracę również wtedy, gdy EXDATE lub filtry ukryją wszystkie wystąpienia.
	const maxWork = 500_000
	var work int64
	step := [...]int64{0, 1, 60, 3600, 86400, 7 * 86400, 28 * 86400, 365 * 86400}
	daysPerPeriod := [...]int64{0, 1, 1, 1, 1, 7, 31, 371}

	zones := 0
	for zone := range cal.Timezones() {
		zones++
		if zones > 100 {
			return errICSRules
		}
		def, err := zone.Definition()
		if err != nil {
			return errICSFormat
		}
		for _, obs := range def.Observances {
			for _, rule := range obs.Rules {
				// Definicje stref opisują doroczne zmiany przesunięcia.
				if rule.Freq != recur.Yearly || len(rule.ByHour)+len(rule.ByMinute)+len(rule.BySecond) != 0 {
					return errICSRules
				}
				work += 10_000 * int64(max(1, len(rule.BySetPos)))
				if work > maxWork {
					return errICSRules
				}
			}
		}
	}

	for event := range cal.Events() {
		if event.UID() == "" {
			return errICSFormat
		}
		rid, override, err := event.RecurrenceID()
		if err != nil {
			return errICSFormat
		}
		skip := event.Transparent() || event.Status() == "CANCELLED"
		if skip && event.Get("DTSTART") == nil {
			if !override {
				rid = ical.NewDateTime(from.UTC())
			}
			event.SetStart(rid)
		}
		start, err := event.Start()
		if err != nil {
			return errICSFormat
		}
		if skip || start.IsDate {
			for _, name := range []string{"RRULE", "EXRULE", "RDATE"} {
				event.Props.Del(name)
			}
			continue
		}
		end, err := event.End()
		if err != nil {
			return errICSFormat
		}
		at := start.In(from.Location()).Unix()
		duration := end.In(from.Location()).Unix() - at
		if start.Floating() && event.Get("DURATION") != nil {
			duration = floatingOccurrenceEnd(event, start, from.Location(), end.In(from.Location()).Unix()) - at
		}
		if duration < 0 {
			return errICSFormat
		}
		if event.Get("DTEND") != nil && (start.Floating() || end.Floating()) && event.IsRecurring() {
			// DTEND definiuje dokładny czas trwania serii, także na granicy zmiany czasu.
			event.SetDuration(ical.DurationOf(time.Duration(duration) * time.Second))
		}
		for p := range event.Props.All("RDATE") {
			if strings.EqualFold(p.Params.Get("VALUE"), "PERIOD") {
				periods, err := p.Periods(cal)
				if err != nil {
					return errICSFormat
				}
				for _, period := range periods {
					duration = max(duration, period.EndTime().In(from.Location()).Unix()-period.Start.In(from.Location()).Unix())
				}
			}
		}
		for _, name := range []string{"RRULE", "EXRULE"} {
			for prop := range event.Props.All(name) {
				rule, err := prop.Recur()
				if err != nil || rule.Validate() != nil {
					return errICSFormat
				}
				first := max(at, from.Unix()-duration-3*86400)
				if rule.Count > 0 {
					first = at
				}
				last := to.Unix() + 3*86400
				if !rule.Until.IsZero() {
					last = min(last, rule.Until.DateTime.In(time.UTC).Unix()+2*86400)
				}
				if last < first {
					continue
				}
				f := rule.Freq
				periods := (last-first)/step[f]/int64(max(rule.Interval, 1)) + 2
				filters := len(rule.BySecond) + len(rule.ByMinute) + len(rule.ByHour) + len(rule.ByDay) +
					len(rule.ByMonthDay) + len(rule.ByYearDay) + len(rule.ByWeekNo) + len(rule.ByMonth) + len(rule.BySetPos)
				if f <= recur.Hourly && rule.Count > 0 && filters == 0 && int64(rule.Count) < periods {
					periods = min(periods, int64(rule.Count)+3*86400/step[f])
				}
				cost := daysPerPeriod[f]
				if f > recur.Hourly {
					cost *= int64(max(1, len(rule.ByHour)))
				}
				if f > recur.Minutely {
					cost *= int64(max(1, len(rule.ByMinute)))
				}
				if f > recur.Secondly {
					cost *= int64(max(1, len(rule.BySecond)))
				}
				work += periods * cost
				if work > maxWork {
					return errICSRules
				}
			}
		}
	}
	return nil
}

func (a *app) importICS(userID int64, r io.Reader, prefix string) (int, error) {
	events, err := a.readICS(r)
	if err != nil {
		return 0, err
	}
	tx, err := a.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	count, err := replaceICSEvents(tx, userID, prefix, events)
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return count, nil
}

func replaceICSEvents(tx *sql.Tx, userID int64, prefix string, events []icsEvent) (int, error) {
	rows, err := tx.Query(`SELECT id,uid,start,recurrence_start,hidden FROM events
		WHERE user_id=? AND source='ics' AND substr(uid,1,length(?))=? ORDER BY hidden DESC,id`, userID, prefix, prefix)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	type key struct {
		uid string
		at  int64
	}
	type stored struct {
		id     int64
		hidden bool
	}
	current, legacy := map[key]stored{}, map[key]stored{}
	obsolete := map[int64]bool{}
	for rows.Next() {
		var uid string
		var start int64
		var recurrence sql.NullInt64
		var event stored
		if err := rows.Scan(&event.id, &uid, &start, &recurrence, &event.hidden); err != nil {
			return 0, err
		}
		bucket, k := current, key{uid, recurrence.Int64}
		if !recurrence.Valid {
			bucket, k = legacy, key{uid, start}
		}
		if _, exists := bucket[k]; !exists {
			bucket[k] = event
		}
		if !event.hidden {
			obsolete[event.id] = true
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	count := 0
	for _, event := range events {
		uid := prefix + event.uid
		old, found := current[key{uid, event.recurrence}]
		if !found {
			k := key{uid, event.recurrence}
			old, found = legacy[k]
			if !found {
				k = key{uid, event.start}
				old, found = legacy[k]
			}
			delete(legacy, k)
		}
		if found {
			if _, err := tx.Exec("UPDATE events SET title=?,start=?,end=?,recurrence_start=? WHERE id=?",
				event.title, event.start, event.end, event.recurrence, old.id); err != nil {
				return 0, err
			}
			delete(obsolete, old.id)
			if old.hidden {
				continue
			}
		} else {
			if _, err := tx.Exec("INSERT INTO events(user_id,title,start,end,source,uid,recurrence_start) VALUES(?,?,?,?,'ics',?,?)",
				userID, event.title, event.start, event.end, uid, event.recurrence); err != nil {
				return 0, err
			}
		}
		count++
	}
	for id := range obsolete {
		if _, err := tx.Exec("DELETE FROM events WHERE id=?", id); err != nil {
			return 0, err
		}
	}
	return count, nil
}

func (a *app) writeFeed(w io.Writer, viewer int64) error {
	now := a.now().In(a.loc)
	from, to := calendarWindow(now)
	rows, err := a.db.Query(`SELECT e.id,e.user_id,u.name,e.title,e.start,e.end,e.source,e.uid,coalesce(e.recurrence_start,e.start)
		FROM events e JOIN users u ON u.id=e.user_id
		WHERE e.hidden=0 AND e.end>? AND e.start<? ORDER BY e.start,e.id`, from.Unix(), to.Unix())
	if err != nil {
		return err
	}
	defer rows.Close()

	cal := ical.NewCalendar("-//Domownik//Kalendarz domowy//PL")
	cal.Props.Add(ical.NewProperty("REFRESH-INTERVAL", "PT30M"))
	cal.Get("REFRESH-INTERVAL").Params.Set("VALUE", "DURATION")
	for rows.Next() {
		var id, userID, start, end, recurrence int64
		var name, title, source, uid string
		if err := rows.Scan(&id, &userID, &name, &title, &start, &end, &source, &uid, &recurrence); err != nil {
			return err
		}
		identity := fmt.Sprintf("event:%d:%d:%d", userID, id, start)
		if source == "ics" {
			identity = fmt.Sprintf("ics:%d:%d:%s", userID, recurrence, uid)
			if userID != viewer {
				title = "Zajęte"
			}
		}
		event := ical.NewEvent(hash(identity)+"@dashboard.zxcvbnms.dev", now)
		event.SetStart(ical.NewDateTime(time.Unix(start, 0).UTC()))
		if end > start {
			event.SetEnd(ical.NewDateTime(time.Unix(end, 0).UTC()))
		}
		summary := strings.Map(func(r rune) rune {
			if unicode.IsControl(r) && r != '\r' && r != '\n' && r != '\t' {
				return ' '
			}
			return r
		}, name+": "+title)
		event.SetSummary(summary)
		cal.Children = append(cal.Children, event.Component)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	return ical.NewEncoder(w).Encode(cal)
}
