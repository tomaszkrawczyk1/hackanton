package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func apiRequest(a *app, method, path, body string, uid int64) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(&http.Cookie{Name: cookieName, Value: fmt.Sprintf("%064d", uid)})
	w := httptest.NewRecorder()
	a.routes().ServeHTTP(w, r)
	return w
}

func testAPIApp(t *testing.T, wall string) *app {
	t.Helper()
	a := testCalendarApp(t, wall)
	for _, id := range []int{1, 2} {
		execTestSQL(t, a, "INSERT INTO sessions VALUES(?,?,?)", hash(fmt.Sprintf("%064d", id)), id, time.Now().Add(time.Hour).Unix())
	}
	return a
}

func TestBrowserMutationProtection(t *testing.T) {
	t.Setenv("COOKIE_PATH", "/dom")
	t.Setenv("INSECURE", "")
	a := testAPIApp(t, "2026-03-26 12:00")
	for _, tc := range []struct {
		origin, site string
		duplicate    bool
		want         int
	}{
		{"https://other.example", "", false, 403},
		{"https://sub.dashboard.zxcvbnms.dev", "same-site", false, 403},
		{"null", "", false, 403},
		{"http://dashboard.zxcvbnms.dev", "", false, 403},
		{"https://dashboard.zxcvbnms.dev", "same-origin", true, 401},
		{"https://dashboard.zxcvbnms.dev", "same-origin", false, 200},
	} {
		r := httptest.NewRequest(http.MethodPost, "https://dashboard.zxcvbnms.dev/api/logout", nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("Sec-Fetch-Site", tc.site)
		r.AddCookie(&http.Cookie{Name: cookieName, Value: fmt.Sprintf("%064d", 1)})
		if tc.duplicate {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: fmt.Sprintf("%064d", 2)})
		}
		w := httptest.NewRecorder()
		a.routes().ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Fatalf("%+v: %d %s", tc, w.Code, w.Body)
		}
		if w.Code == 200 {
			cs := w.Result().Cookies()
			if len(cs) != 1 || cs[0].Path != "/dom" || !cs[0].Secure || !cs[0].HttpOnly || cs[0].MaxAge != -1 {
				t.Fatalf("ciasteczko: %v", cs)
			}
		}
	}
	if w := apiRequest(a, "GET", "/api/state", "", 1); w.Code != 401 {
		t.Fatalf("sesja po wylogowaniu: %d", w.Code)
	}
}

func TestRequestValidationAndRollback(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	tests := []struct {
		method, path, body string
		want               int
	}{
		{"PATCH", "/api/settings", `{"equipment":["piekarnik"],"budget":-1}`, 400},
		{"PATCH", "/api/me", `{"diet":"test","presence":"?"}`, 400},
		{"PATCH", "/api/me", `{"diet":"test","ics_url":"https://127.0.0.1/"}`, 400},
		{"PATCH", "/api/settings", "{} {}", 400},
		{"PATCH", "/api/settings", "null", 400},
		{"PATCH", "/api/shopping/1", `{}`, 400},
		{"PATCH", "/api/settings", "{}" + strings.Repeat(" ", 1<<20), 413},
		{"POST", "/api/receipt", `{"date":"2026-03-26","items":[{"name":"jabłko"},{"name":""}]}`, 400},
	}
	for _, tc := range tests {
		if w := apiRequest(a, tc.method, tc.path, tc.body, 1); w.Code != tc.want {
			t.Errorf("%s: %d %s", tc.path, w.Code, w.Body)
		}
	}
	var diet string
	var n int
	if err := a.db.QueryRow("SELECT diet,(SELECT count(*) FROM receipts) FROM users WHERE id=1").Scan(&diet, &n); err != nil || diet != "" || n != 0 || a.setting("equipment") != "" {
		t.Fatalf("częściowy zapis: %q, %d, %v", diet, n, err)
	}
}

func TestProductMealAndEventAuthorization(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, `INSERT INTO products(id,name,category,owner_id,locked,opened) VALUES
		(1,'Jabłko','owoce',2,1,''),(2,'Sok','napoje',1,1,'2026-03-24')`)
	execTestSQL(t, a, "INSERT INTO events(id,user_id,title,start,end,demo) VALUES(1,3,'Demo',1,2,1)")
	cases := []struct {
		method, path, body string
		code               int
	}{
		{"PATCH", "/api/products/1", `{"locked":false}`, 403},
		{"DELETE", "/api/products/1", "", 403},
		{"DELETE", "/api/events/1", "", 403},
		{"POST", "/api/meals", `{"title":"Zupa","uses":[{"id":2,"left_pct":20},{"id":1,"left_pct":0}]}`, 403},
		{"POST", "/api/meals", `{"title":"Zupa","uses":[{"id":2}]}`, 400},
		{"PATCH", "/api/products/2", `{"owner_id":1.5}`, 400},
		{"PATCH", "/api/products/2", `{"left_pct":0.5}`, 400},
		{"PATCH", "/api/products/2", `{"owner_id":999}`, 400},
		{"PATCH", "/api/products/2", `{"opened":true,"owner_id":null,"locked":true}`, 200},
	}
	for _, tc := range cases {
		if w := apiRequest(a, tc.method, tc.path, tc.body, 1); w.Code != tc.code {
			t.Errorf("%s: %d %s", tc.path, w.Code, w.Body)
		}
	}
	rows, err := a.rows("SELECT opened,owner_id,locked,left_pct FROM products WHERE id=2")
	if err != nil || len(rows) != 1 || rows[0]["opened"] != "2026-03-24" || rows[0]["owner_id"] != nil || rows[0]["locked"] != int64(0) || rows[0]["left_pct"] != int64(100) {
		t.Fatalf("produkt: %v %v", rows, err)
	}
	if w := apiRequest(a, "PATCH", "/api/products/2", `{"left_pct":0,"status":"trashed"}`, 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	if w := apiRequest(a, "POST", "/api/meals", `{"title":"Zupa","uses":[{"id":2,"left_pct":0}]}`, 1); w.Code != 400 {
		t.Fatal(w.Body)
	}
	rows, err = a.rows("SELECT status FROM products WHERE id=2")
	if err != nil || len(rows) != 1 || rows[0]["status"] != "trashed" {
		t.Fatalf("status: %v %v", rows, err)
	}
}

func TestBudgetUsesWarsawCalendarMonthAndReceipts(t *testing.T) {
	a := testAPIApp(t, "2026-04-01 00:01")
	now := a.now().UTC()
	a.now = func() time.Time { return now }
	execTestSQL(t, a, "INSERT INTO receipts(id,date) VALUES(1,'2026-03-31'),(2,'2026-04-01'),(3,'2026-05-01')")
	execTestSQL(t, a, `INSERT INTO products(name,category,price,receipt_id,status) VALUES
		('stary','inne',100,1,'active'),('kupiony','inne',200,2,'used'),
		('ręczny','inne',300,NULL,'active'),('maj','inne',400,3,'active')`)
	total, by, err := a.spending()
	if err != nil || total != 200 || by["inne"] != 200 {
		t.Fatalf("budżet: %d %v %v", total, by, err)
	}
	execTestSQL(t, a, "UPDATE products SET price=200.5 WHERE receipt_id=2")
	if _, _, err := a.spending(); err == nil {
		t.Fatal("zaakceptowano ułamkowe grosze z bazy")
	}
}

func TestWastedCountsFoodTrashedThisWarsawMonth(t *testing.T) {
	a := testAPIApp(t, "2026-04-01 00:01")
	now := a.now().UTC()
	a.now = func() time.Time { return now }
	execTestSQL(t, a, `INSERT INTO products(id,name,category,price,left_pct,status,trashed_on) VALUES
		(1,'wyrzucany teraz','inne',999,50,'active',''),
		(2,'wyrzucony w marcu','inne',900,100,'trashed','2026-03-31'),
		(3,'rabat','inne',-500,100,'trashed','2026-04-01'),
		(4,'płyn','chemia',700,100,'trashed','2026-04-01'),
		(5,'jednak zużyty','inne',800,100,'used','2026-04-01')`)
	for _, id := range []int{1, 2} {
		if w := apiRequest(a, "PATCH", fmt.Sprintf("/api/products/%d", id), `{"status":"trashed"}`, 1); w.Code != 200 {
			t.Fatal(w.Body)
		}
	}
	if sum, err := a.wasted(); err != nil || sum != 499 {
		t.Fatalf("wyrzucone: %d %v", sum, err)
	}
}

func TestShoppingToFridgeMovesBoughtItemOnce(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, `INSERT INTO shopping(id,name,price,done) VALUES
		(1,'Jogurt',399,1),(2,'Masło',749,0),(3,'Za drogie',1000000000,1)`)
	for _, tc := range []struct{ id, want int }{{1, 200}, {1, 404}, {2, 404}, {3, 400}} {
		if w := apiRequest(a, "POST", fmt.Sprintf("/api/shopping/%d/fridge", tc.id), "", 1); w.Code != tc.want {
			t.Errorf("%d: %d %s", tc.id, w.Code, w.Body)
		}
	}
	rows, err := a.rows("SELECT name,category,price,expiry,(SELECT group_concat(id) FROM shopping) listed FROM products")
	if err != nil || len(rows) != 1 || rows[0]["name"] != "Jogurt" || rows[0]["category"] != "nabial" || rows[0]["price"] != int64(399) ||
		rows[0]["expiry"] != "2026-04-05" || rows[0]["listed"] != "2,3" {
		t.Fatalf("produkty: %v %v", rows, err)
	}
}

func TestDemoRemovalIsAtomicAndUnlocksRealProducts(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "INSERT INTO receipts(id,date,demo) VALUES(1,'2026-03-25',1)")
	execTestSQL(t, a, "INSERT INTO products(name,category,owner_id,locked,receipt_id) VALUES('prawdziwy','inne',3,1,1)")
	execTestSQL(t, a, "INSERT INTO events(user_id,title,start,end,demo) VALUES(3,'demo',1,2,1)")
	execTestSQL(t, a, `CREATE TRIGGER reject_demo_delete BEFORE DELETE ON users WHEN old.demo=1 BEGIN SELECT raise(ABORT,'test'); END`)
	if w := apiRequest(a, "DELETE", "/api/demo", "", 1); w.Code != 500 {
		t.Fatal(w.Body)
	}
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM receipts").Scan(&count); err != nil || count != 1 {
		t.Fatalf("transakcja: %d %v", count, err)
	}
	execTestSQL(t, a, "DROP TRIGGER reject_demo_delete")
	if w := apiRequest(a, "DELETE", "/api/demo", "", 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	rows, err := a.rows("SELECT owner_id,locked,receipt_id,(SELECT count(*) FROM events) events FROM products")
	if err != nil || len(rows) != 1 || rows[0]["owner_id"] != nil || rows[0]["receipt_id"] != nil || rows[0]["locked"] != int64(0) || rows[0]["events"] != int64(0) {
		t.Fatalf("resztki demo: %v %v", rows, err)
	}
}

func TestChatStateAndRecipeValidation(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	now := a.now()
	execTestSQL(t, a, "UPDATE users SET allergens='[\"mleko\"]' WHERE id=1")
	execTestSQL(t, a, "INSERT INTO products(id,name,category) VALUES(1,'Jabłko','owoce'),(2,'Produkt X','nabial')")
	execTestSQL(t, a, "INSERT INTO events(user_id,title,start,end,source) VALUES(2,'PrywatnaNazwa',?,?,'ics')", now.Unix(), now.Add(time.Hour).Unix())
	if w := apiRequest(a, "GET", "/api/state", "", 1); w.Code != 200 || strings.Contains(w.Body.String(), "PrywatnaNazwa") || !strings.Contains(w.Body.String(), "Zajęte") {
		t.Fatal(w.Body)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct{ Messages []msg }
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		context := fmt.Sprint(request.Messages)
		if strings.Contains(context, "PrywatnaNazwa") || strings.Contains(context, "Produkt X,") {
			t.Errorf("niedozwolony kontekst: %s", context)
		}
		if !strings.Contains(context, "domowym kucharzem") && !strings.Contains(context, "alergie: mleko") {
			t.Errorf("chat does not know allergies: %s", context)
		}
		answer := `{"reply":"Sprawdzam","actions":[{"type":"cancel","id":1},{"type":"event","title":"Luka","start":"2026-03-29T02:30","end":"2026-03-29T04:30"}]}`
		if strings.Contains(context, "domowym kucharzem") {
			answer = `{"recipes":[
			{"title":"próba 1","minutes":10,"portions":1,"uses":[1,2],"steps":["Pokrój"]},
			{"title":"próba 2","minutes":10,"portions":1,"uses":[1],"steps":["Pokrój"],"note":"Dodaj mleko"},
			{"title":"Sałatka","minutes":10,"portions":1,"uses":[1],"steps":["Pokrój jabłko"]}]}`
		}
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": answer}}}})
	}))
	defer server.Close()
	a.llm = server.URL + "/v1"
	if w := apiRequest(a, "POST", "/api/recipes", `{"eaters":[1,1]}`, 1); w.Code != 200 || !strings.Contains(w.Body.String(), `"rejected":2`) || !strings.Contains(w.Body.String(), "Sałatka") {
		t.Fatal(w.Body)
	}
	if w := apiRequest(a, "POST", "/api/chat", `{"messages":[{"role":"user","content":"Test"}]}`, 1); w.Code != 200 || !strings.Contains(w.Body.String(), `"actions":[]`) {
		t.Fatal(w.Body)
	}
}

func TestListEventsRangeAndPrivacy(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	day := int64(86400)
	base := a.now().Unix() + 100*day
	execTestSQL(t, a, `INSERT INTO events(user_id,title,start,end,source,hidden) VALUES
		(2,'PrywatnaNazwa',?,?,'ics',0),(2,'Kino',?,?,'manual',0),(1,'Ukryte',?,?,'ics',1),(1,'Wcześniej',?,?,'manual',0)`,
		base, base+3600, base+7200, base+9000, base, base+3600, base-2*day, base-day)
	w := apiRequest(a, "GET", fmt.Sprintf("/api/events?from=%d&to=%d", base-day, base+day), "", 1)
	var out struct{ Events []struct{ Title string } }
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil {
		t.Fatal(w.Code, w.Body)
	}
	var titles []string
	for _, e := range out.Events {
		titles = append(titles, e.Title)
	}
	if strings.Join(titles, ",") != "Zajęte,Kino" {
		t.Fatalf("wpisy: %v", titles)
	}
	for _, q := range []string{"", "from=10&to=5", fmt.Sprintf("from=0&to=%d", 63*day), "from=a&to=1"} {
		if w := apiRequest(a, "GET", "/api/events?"+q, "", 1); w.Code != 400 {
			t.Fatalf("%q: %d", q, w.Code)
		}
	}
}

func TestWrongModelTypesReturnGatewayError(t *testing.T) {
	t.Setenv("CHAT_AGENT", "legacy-llm")
	a := testAPIApp(t, "2026-03-26 12:00")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"choices":[{"message":{"content":"{\"reply\":123}"}}]}`)
	}))
	defer server.Close()
	a.llm = server.URL + "/v1"
	if w := apiRequest(a, "POST", "/api/chat", `{"messages":[{"role":"user","content":"Test"}]}`, 1); w.Code != 502 {
		t.Fatalf("%d: %s", w.Code, w.Body)
	}
}

func TestWarsawPresenceAcrossMidnightAndDST(t *testing.T) {
	a := testAPIApp(t, "2026-03-29 01:45")
	now := a.now()
	for _, body := range []string{
		`{"title":"noc","start":"2026-03-28T23:30","end":"2026-03-29T03:30"}`,
		`{"title":"dalej","start":"2026-03-29T03:15","end":"2026-03-29T04:30"}`,
	} {
		if w := apiRequest(a, "POST", "/api/events", body, 1); w.Code != 200 {
			t.Fatal(w.Body)
		}
	}
	if w := apiRequest(a, "POST", "/api/events", `{"title":"luka","start":"2026-03-29T02:30","end":"2026-03-29T04:30"}`, 1); w.Code != 400 {
		t.Fatal(w.Body)
	}
	want := time.Date(2026, 3, 29, 4, 30, 0, 0, a.loc).Unix()
	p, err := a.presence(now.UTC())
	if err != nil || p[1]["status"] != "away" || p[1]["until"] != want {
		t.Fatalf("obecność: %v %v", p, err)
	}
	execTestSQL(t, a, "UPDATE users SET presence='home',presence_at=? WHERE id=1", now.Add(-4*time.Hour).Unix())
	p, err = a.presence(now)
	if err != nil || p[1]["status"] != "away" || p[1]["manual"] != false {
		t.Fatalf("stary status: %v %v", p, err)
	}
	// A phone in Wi-Fi brings its owner home; a disconnected one changes nothing.
	if err := ensurePhones(a.db); err != nil {
		t.Fatal(err)
	}
	execTestSQL(t, a, "UPDATE guard_devices SET connected=1 WHERE user_id=1")
	p, err = a.presence(now)
	if err != nil || p[1]["status"] != "home" || p[1]["until"] != int64(0) || p[1]["wifi"] != true || p[2]["status"] != "home" || p[2]["wifi"] != false {
		t.Fatalf("telefon w Wi-Fi: %v %v", p, err)
	}
	// Presence set by hand today wins over Wi-Fi.
	execTestSQL(t, a, "UPDATE users SET presence='away',presence_at=? WHERE id=1", now.Unix())
	p, err = a.presence(now)
	if err != nil || p[1]["status"] != "away" || p[1]["manual"] != true || p[1]["wifi"] != true {
		t.Fatalf("ręcznie poza domem: %v %v", p, err)
	}
	execTestSQL(t, a, "UPDATE users SET presence='',presence_at=0 WHERE id=1")
	execTestSQL(t, a, "UPDATE guard_devices SET connected=0 WHERE user_id=1")
	p, err = a.presence(now)
	if err != nil || p[1]["status"] != "away" || p[1]["until"] != want {
		t.Fatalf("telefon rozłączony: %v %v", p, err)
	}
	s, _, valid := a.eventTimes("2026-10-25T02:30", "2026-10-25T03:30")
	if !valid || s.UTC().Hour() != 0 {
		t.Fatalf("powtórzona godzina: %s", s)
	}
}

func TestDinnerStartFindsFirstCommonHour(t *testing.T) {
	at := func(a *app, wall string) int64 {
		when, err := time.ParseInLocation("2006-01-02 15:04", wall, a.loc)
		if err != nil {
			t.Fatal(err)
		}
		return when.Unix()
	}
	type event struct {
		user       int
		start, end string
		hidden     bool
	}
	// 2026-03-28 is a Saturday, the clock changes on Sunday.
	for _, tc := range []struct {
		name, now string
		presence  string // of user 1, set today
		events    []event
		want      string
	}{
		{"wolny dzień", "2026-03-28 12:00", "", nil, "2026-03-28 16:00"},
		{"nie w przeszłości", "2026-03-28 18:20", "", nil, "2026-03-28 18:20"},
		{"za późno na dziś", "2026-03-28 20:01", "", nil, "2026-03-29 16:00"},
		{"luka krótsza niż godzina", "2026-03-28 12:00", "", []event{
			{1, "2026-03-28 10:00", "2026-03-28 17:00", false}, {2, "2026-03-28 17:59", "2026-03-28 19:00", false}}, "2026-03-28 19:00"},
		{"luka równa godzinie", "2026-03-28 12:00", "", []event{
			{1, "2026-03-28 10:00", "2026-03-28 17:00", false}, {2, "2026-03-28 18:00", "2026-03-28 22:00", false}}, "2026-03-28 17:00"},
		{"ukryte i cudze wpisy", "2026-03-28 12:00", "", []event{
			{1, "2026-03-28 15:00", "2026-03-28 22:00", true}, {3, "2026-03-28 15:00", "2026-03-28 22:00", false}}, "2026-03-28 16:00"},
		{"ręcznie poza domem", "2026-03-28 12:00", "away", nil, "2026-03-29 16:00"},
		{"ręcznie w domu tylko dziś", "2026-03-28 12:00", "home", []event{
			{1, "2026-03-28 10:00", "2026-03-29 18:00", false}, {2, "2026-03-28 12:00", "2026-03-28 22:00", false}}, "2026-03-29 18:00"},
		{"brak terminu", "2026-03-28 12:00", "", []event{{2, "2026-03-28 10:00", "2026-04-04 10:00", false}}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := testAPIApp(t, tc.now)
			execTestSQL(t, a, "UPDATE users SET presence=?,presence_at=? WHERE id=1", tc.presence, a.now().Unix())
			for _, e := range tc.events {
				execTestSQL(t, a, "INSERT INTO events(user_id,title,start,end,hidden) VALUES(?,'x',?,?,?)", e.user, at(a, e.start), at(a, e.end), e.hidden)
			}
			want := int64(0)
			if tc.want != "" {
				want = at(a, tc.want)
			}
			w := apiRequest(a, "POST", "/api/dinner", `{"eaters":[1,2]}`, 1)
			if w.Code != 200 || strings.TrimSpace(w.Body.String()) != fmt.Sprintf(`{"start":%d}`, want) {
				t.Fatalf("%d %s, oczekiwano %d", w.Code, w.Body, want)
			}
		})
	}
}

func TestJoinRotatesExistingSession(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "INSERT INTO settings VALUES('invite','sample')")
	w := apiRequest(a, "POST", "/api/join", `{"name":"Nowy","password":"długie-hasło","code":"sample"}`, 1)
	if w.Code != 200 {
		t.Fatal(w.Body)
	}
	if old := apiRequest(a, "GET", "/api/state", "", 1); old.Code != 401 {
		t.Fatalf("poprzednia sesja: %d", old.Code)
	}
	cs := w.Result().Cookies()
	if len(cs) != 1 || len(cs[0].Value) != 64 {
		t.Fatalf("nowa sesja: %v", cs)
	}
	again := apiRequest(a, "POST", "/api/join", `{"name":"Nowy","password":"długie-hasło","code":"sample"}`, 2)
	if again.Code != 400 {
		t.Fatal(again.Body)
	}
	if previous := apiRequest(a, "GET", "/api/state", "", 2); previous.Code != 200 {
		t.Fatalf("sesja po błędzie: %d", previous.Code)
	}
}

func TestReceiptKeepsHistoricalDateAndChecksCents(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		answer := `{"store":"Sklep","date":"2024-01-15","total":0.30,"items":[{"name":"Jabłko","price":0.10},{"name":"Gruszka","price":0.20}]}`
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": answer}}}})
	}))
	defer server.Close()
	a.llm = server.URL + "/v1"
	got, err := a.readReceipt(t.Context(), []byte("test"), "image/jpeg")
	if err != nil || got.Date != "2024-01-15" || !got.Match || len(got.Items) != 2 || got.Items[0].Expiry != "2024-01-22" {
		t.Fatalf("paragon: %+v %v", got, err)
	}
}

func TestRecipesSkipFoodExpiredBeforePlannedMeal(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	a.llm = "" // Reaching the model gives 502.
	execTestSQL(t, a, "INSERT INTO products(name,category,expiry) VALUES('Jabłko','owoce','2026-03-27')")
	for days, want := range map[int]int{0: 502, 1: 502, 2: 400} {
		body := fmt.Sprintf(`{"eaters":[1],"at":%d}`, a.now().AddDate(0, 0, days).Unix())
		if w := apiRequest(a, "POST", "/api/recipes", body, 1); w.Code != want {
			t.Fatalf("meal in %d days: %d %s", days, w.Code, w.Body)
		}
	}
}

func TestDuplicateReceiptIsRejected(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	for _, tc := range []struct {
		body string
		want int
	}{
		{`{"store":"Sklep","date":"2026-03-26","items":[{"name":"Chleb","price":4.99},{"name":"Mleko","price":3.49}]}`, 200},
		{`{"store":"SKLEP","date":"2026-03-26","items":[{"name":"Chleb żytni","price":4.99},{"name":"Mleko","price":3.49}]}`, 409},
		{`{"store":"Sklep","date":"2026-03-26","items":[{"name":"Chleb","price":8.48}]}`, 200},
		{`{"store":"Sklep","date":"2026-03-26","items":[{"name":"Baton","price":8.48}]}`, 200},
		{`{"store":"Sklep","date":"2026-03-25","items":[{"name":"Chleb","price":4.99},{"name":"Mleko","price":3.49}]}`, 200},
	} {
		if w := apiRequest(a, "POST", "/api/receipt", tc.body, 1); w.Code != tc.want {
			t.Fatalf("%s: %d %s", tc.body, w.Code, w.Body)
		}
	}
	rows, err := a.rows("SELECT id FROM products")
	if err != nil || len(rows) != 6 {
		t.Fatalf("products after a rejected duplicate: %d %v", len(rows), err)
	}
}

func TestLoginLimitCountsOnlyFailures(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	execTestSQL(t, a, "INSERT INTO settings VALUES('invite','sample')")
	send := func(path, password string) int {
		r := httptest.NewRequest("POST", path, strings.NewReader(`{"name":"Limit","password":"`+password+`","code":"sample"}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Cf-Connecting-Ip", "192.0.2.77")
		w := httptest.NewRecorder()
		a.routes().ServeHTTP(w, r)
		return w.Code
	}
	if code := send("/api/join", "good-password"); code != 200 {
		t.Fatal(code)
	}
	for i := range 16 {
		if code := send("/api/login", "good-password"); code != 200 {
			t.Fatalf("login %d: %d", i, code)
		}
	}
	for i := range 15 {
		if code := send("/api/login", "wrong-password"); code != 403 {
			t.Fatalf("failure %d: %d", i, code)
		}
	}
	if code := send("/api/login", "good-password"); code != 429 {
		t.Fatalf("after the limit: %d", code)
	}
}

func guardStatus(t *testing.T, a *app) (string, int64) {
	t.Helper()
	g, err := a.guardState()
	if err != nil {
		t.Fatal(err)
	}
	return g["status"].(string), g["deadline"].(int64)
}

func guardNotifs(t *testing.T, a *app, title string) string {
	t.Helper()
	var users string
	if err := a.db.QueryRow("SELECT coalesce(group_concat(user_id),'') FROM (SELECT user_id FROM notifs WHERE title=? ORDER BY user_id)", title).Scan(&users); err != nil {
		t.Fatal(err)
	}
	return users
}

func TestGuardDecisions(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	now := a.now()
	a.now = func() time.Time { return now }
	call := func(method, path, body string, uid int64, want int) {
		t.Helper()
		if w := apiRequest(a, method, path, body, uid); w.Code != want {
			t.Fatalf("%s %s %s: %d %s", method, path, body, w.Code, w.Body)
		}
	}
	call("POST", "/api/guard/devices", `{"name":"Pani Ania (sprzątanie)"}`, 1, 200)
	ids := map[string]int64{}
	rows, err := a.rows("SELECT d.id," + guardDeviceName + " name FROM guard_devices d LEFT JOIN users u ON u.id=d.user_id")
	if err != nil || len(rows) != 4 {
		t.Fatalf("urządzenia: %v %v", rows, err)
	}
	for _, r := range rows {
		ids[textValue(r["name"])] = r["id"].(int64)
	}
	phone := fmt.Sprintf(`{"id":%d,"connected":%%t}`, ids["Telefon: Ola"])
	guest := fmt.Sprintf(`{"id":%d,"connected":%%t}`, ids["Pani Ania (sprzątanie)"])

	// Domownik wraca przed końcem odliczania.
	call("POST", "/api/guard/door", "", 1, 200)
	if s, d := guardStatus(t, a); s != "counting" || d != now.Unix()+60 {
		t.Fatalf("po wejściu: %s %d", s, d)
	}
	now = now.Add(59 * time.Second)
	call("POST", "/api/guard/wifi", fmt.Sprintf(phone, true), 2, 200)
	if s, _ := guardStatus(t, a); s != "idle" {
		t.Fatalf("po powrocie: %s", s)
	}

	// Ktoś z domowników jest w domu: tylko wpis.
	call("POST", "/api/guard/door", "", 1, 200)
	if s, _ := guardStatus(t, a); s != "idle" {
		t.Fatalf("drzwi, gdy ktoś jest: %s", s)
	}

	// Gość przerywa odliczanie bez alarmu.
	call("POST", "/api/guard/wifi", fmt.Sprintf(phone, false), 1, 200)
	call("POST", "/api/guard/door", "", 1, 200)
	call("POST", "/api/guard/wifi", fmt.Sprintf(guest, true), 1, 200)
	if s, _ := guardStatus(t, a); s != "idle" || guardNotifs(t, a, "Gość w domu") != "1,2" || guardNotifs(t, a, "Alarm w domu") != "" {
		t.Fatalf("gość: %s %q", s, guardNotifs(t, a, "Gość w domu"))
	}

	// Nikt się nie łączy: alarm po krótszym odliczaniu, wysłany raz.
	call("POST", "/api/guard/wifi", fmt.Sprintf(guest, false), 1, 200)
	call("PATCH", "/api/guard", `{"delay":9}`, 1, 400)
	call("PATCH", "/api/guard", `{"delay":61}`, 1, 400)
	call("PATCH", "/api/guard", `{"delay":10}`, 1, 200)
	call("POST", "/api/guard/door", "", 1, 200)
	now = now.Add(9 * time.Second)
	if err := a.guardCheck(t.Context()); err != nil {
		t.Fatal(err)
	}
	if s, _ := guardStatus(t, a); s != "counting" {
		t.Fatalf("przed terminem: %s", s)
	}
	now = now.Add(time.Second)
	for range 2 {
		if err := a.guardCheck(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if s, _ := guardStatus(t, a); s != "alarm" || guardNotifs(t, a, "Alarm w domu") != "1,2" {
		t.Fatalf("alarm: %s %q", s, guardNotifs(t, a, "Alarm w domu"))
	}

	// Spóźniony telefon nie wyłącza alarmu; robi to dopiero domownik.
	call("POST", "/api/guard/wifi", fmt.Sprintf(phone, true), 1, 200)
	if s, _ := guardStatus(t, a); s != "alarm" {
		t.Fatalf("po spóźnionym powrocie: %s", s)
	}
	call("POST", "/api/guard/dismiss", "", 2, 200)
	call("POST", "/api/guard/dismiss", "", 2, 409)
	var who int64
	if err := a.db.QueryRow("SELECT user_id FROM guard_log WHERE kind='dismiss'").Scan(&who); err != nil || who != 2 {
		t.Fatalf("kto wyłączył: %d %v", who, err)
	}
	if s, _ := guardStatus(t, a); s != "idle" {
		t.Fatalf("po wyłączeniu: %s", s)
	}
	call("DELETE", fmt.Sprintf("/api/guard/devices/%d", ids["Telefon: Ola"]), "", 1, 404)
}

func TestGuardAlarmAfterRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "domownik.db")
	db, err := openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO users(id,name,color) VALUES(1,'Ola','x'); INSERT INTO settings VALUES('guard_status','counting'),('guard_deadline','1000')"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	db, err = openDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a := &app{db: db, loc: time.UTC, now: func() time.Time { return time.Unix(1001, 0) }}
	if err := a.guardCheck(t.Context()); err != nil {
		t.Fatal(err)
	}
	if s, _ := guardStatus(t, a); s != "alarm" || guardNotifs(t, a, "Alarm w domu") != "1" {
		t.Fatalf("po restarcie: %s %q", s, guardNotifs(t, a, "Alarm w domu"))
	}
}

func TestGuardDemoCleanup(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	if w := apiRequest(a, "POST", "/api/demo", "", 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	if _, err := a.guardState(); err != nil {
		t.Fatal(err)
	}
	var demoPhone, demoGuest int64
	if err := a.db.QueryRow(`SELECT (SELECT min(d.id) FROM guard_devices d JOIN users u ON u.id=d.user_id WHERE u.demo=1),
		(SELECT min(id) FROM guard_devices WHERE user_id IS NULL AND demo=1)`).Scan(&demoPhone, &demoGuest); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{demoGuest, demoPhone} {
		apiRequest(a, "POST", "/api/guard/door", "", 1)
		if w := apiRequest(a, "POST", "/api/guard/wifi", fmt.Sprintf(`{"id":%d,"connected":true}`, id), 1); w.Code != 200 {
			t.Fatal(w.Body)
		}
	}
	if w := apiRequest(a, "DELETE", "/api/demo", "", 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	var devices, demoLogs, logs int
	if err := a.db.QueryRow(`SELECT (SELECT count(*) FROM guard_devices WHERE demo=1 OR user_id IS NULL),
		(SELECT count(*) FROM guard_log WHERE demo=1 OR device_id IS NOT NULL), (SELECT count(*) FROM guard_log)`).Scan(&devices, &demoLogs, &logs); err != nil {
		t.Fatal(err)
	}
	// Zostają tylko dwa wpisy o wejściu przez drzwi, niezwiązane z urządzeniami demo.
	if devices != 0 || demoLogs != 0 || logs != 2 {
		t.Fatalf("resztki strażnika: %d %d %d", devices, demoLogs, logs)
	}
}

func TestGuardAlarmAfterResetNotifies(t *testing.T) {
	a := testAPIApp(t, "2026-03-26 12:00")
	now := a.now()
	a.now = func() time.Time { return now }
	alarms := func() int {
		rows, err := a.rows("SELECT id FROM notifs WHERE title='Alarm w domu'")
		if err != nil {
			t.Fatal(err)
		}
		return len(rows)
	}
	breakIn := func(doors int) {
		t.Helper()
		for range doors {
			if w := apiRequest(a, "POST", "/api/guard/door", "", 1); w.Code != 200 {
				t.Fatal(w.Body)
			}
		}
		now = now.Add(61 * time.Second)
		if err := a.guardCheck(t.Context()); err != nil {
			t.Fatal(err)
		}
		if w := apiRequest(a, "POST", "/api/guard/dismiss", "", 1); w.Code != 200 {
			t.Fatal(w.Body)
		}
	}
	// Two door entries before the reset put the alarm at the log id the next alarm gets after it.
	breakIn(2)
	per := alarms()
	if per == 0 {
		t.Fatal("no alarm notifications")
	}
	// Reset clears the log; new entries must not reuse old notification keys.
	if w := apiRequest(a, "POST", "/api/guard/reset", "", 1); w.Code != 200 {
		t.Fatal(w.Body)
	}
	for i := 2; i <= 3; i++ {
		breakIn(1)
		if got := alarms(); got != i*per {
			t.Fatalf("alarm %d after reset: %d notifications, want %d", i, got, i*per)
		}
	}
}
