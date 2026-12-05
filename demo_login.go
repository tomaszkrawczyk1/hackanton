package main

import (
	"net/http"
	"strings"
)

type demoLoginAccount struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	Color string `json:"color"`
}

func (a *app) demoLoginRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /api/demo/accounts", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		accounts, err := a.demoLoginAccounts(r)
		reply(w, map[string]any{"accounts": accounts}, err)
	})
	login := func(mobile bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			id, err := a.demoLoginID(r)
			if err != nil {
				reply(w, nil, err)
				return
			}
			if mobile {
				v, err := a.mobileSession(r, id)
				reply(w, v, err)
				return
			}
			reply(w, nil, a.signinSession(w, r, id))
		}
	}
	m.HandleFunc("POST /api/demo/login", login(false))
	m.HandleFunc("POST /api/mobile/demo/login", login(true))
}

func (a *app) demoLoginAccounts(r *http.Request) ([]demoLoginAccount, error) {
	if env("DEMO_LOGINS", "") != "1" {
		return nil, userErr{404, "Logowanie demo jest wyłączone."}
	}
	rows, err := a.db.QueryContext(r.Context(), `
		SELECT id, name, color FROM users
		WHERE demo=1 OR instr(',' || ? || ',', ',' || id || ',') > 0
		ORDER BY demo, id`, env("DEMO_LOGIN_MEMBER_IDS", ""))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	accounts := []demoLoginAccount{}
	roles := map[string]string{"Marta": "Mama", "Tomek": "Tata", "Zosia": "Córka", "Ola": "Domowniczka"}
	for rows.Next() {
		var account demoLoginAccount
		if err := rows.Scan(&account.ID, &account.Name, &account.Color); err != nil {
			return nil, err
		}
		account.Name = strings.TrimSuffix(account.Name, " (demo)")
		account.Role = roles[account.Name]
		if account.Role == "" {
			account.Role = "Domownik"
		}
		accounts = append(accounts, account)
	}
	return accounts, rows.Err()
}

func (a *app) demoLoginID(r *http.Request) (int64, error) {
	accounts, err := a.demoLoginAccounts(r)
	if err != nil {
		return 0, err
	}
	if err := authLimit(r); err != nil {
		return 0, err
	}
	var in struct{ ID int64 }
	if err := decode(r, &in); err != nil {
		return 0, err
	}
	for _, account := range accounts {
		if account.ID == in.ID {
			return account.ID, nil
		}
	}
	return 0, userErr{403, "To konto nie jest dostępne w demo."}
}
