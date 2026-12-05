package main

import (
	"database/sql"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL, diet TEXT NOT NULL DEFAULT '', allergens TEXT NOT NULL DEFAULT '[]',
  ics_url TEXT NOT NULL DEFAULT '', ics_error TEXT NOT NULL DEFAULT '', ics_at INTEGER NOT NULL DEFAULT 0,
  presence TEXT NOT NULL DEFAULT '', presence_at INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, store TEXT, date TEXT NOT NULL, user_id INTEGER REFERENCES users ON DELETE SET NULL, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, qty TEXT NOT NULL DEFAULT '', category TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0, receipt_id INTEGER REFERENCES receipts ON DELETE SET NULL,
  expiry TEXT NOT NULL DEFAULT '', estimated INTEGER NOT NULL DEFAULT 0, opened TEXT NOT NULL DEFAULT '',
  left_pct INTEGER NOT NULL DEFAULT 100, owner_id INTEGER REFERENCES users ON DELETE SET NULL,
  locked INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, title TEXT NOT NULL,
  start INTEGER NOT NULL, end INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'manual', uid TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ev_end ON events(end);
CREATE INDEX IF NOT EXISTS ev_user_start ON events(user_id,start);
CREATE TABLE IF NOT EXISTS meals(id INTEGER PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL, by_id INTEGER REFERENCES users ON DELETE SET NULL, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS shopping(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS notifs(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, key TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id,key));
CREATE TABLE IF NOT EXISTS push(endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, sub TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS guard_devices(id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', user_id INTEGER UNIQUE REFERENCES users ON DELETE CASCADE, connected INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS guard_log(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL, device_id INTEGER REFERENCES guard_devices ON DELETE SET NULL, user_id INTEGER REFERENCES users ON DELETE SET NULL, demo INTEGER NOT NULL DEFAULT 0);
`

func openDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema + domofonSchema + houseAgentSchema + guardCameraSchema); err != nil {
		db.Close()
		return nil, err
	}
	tx, err := db.Begin()
	if err != nil {
		db.Close()
		return nil, err
	}
	defer tx.Rollback()
	for _, col := range []struct{ table, name, definition string }{
		{"users", "ics_revision", "INTEGER NOT NULL DEFAULT 0"},
		{"events", "recurrence_start", "INTEGER"},
		{"events", "status", "TEXT NOT NULL DEFAULT 'away'"},
		{"products", "trashed_on", "TEXT NOT NULL DEFAULT ''"},
	} {
		var exists int
		err = tx.QueryRow("SELECT count(*) FROM pragma_table_info(?) WHERE name=?", col.table, col.name).Scan(&exists)
		if err == nil && exists == 0 {
			_, err = tx.Exec("ALTER TABLE " + col.table + " ADD COLUMN " + col.name + " " + col.definition)
		}
		if err != nil {
			tx.Rollback()
			db.Close()
			return nil, err
		}
	}
	if _, err := tx.Exec("UPDATE products SET locked=0 WHERE owner_id IS NULL AND locked<>0"); err != nil {
		tx.Rollback()
		db.Close()
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func (a *app) setting(k string) string {
	var v string
	a.db.QueryRow("SELECT value FROM settings WHERE key=?", k).Scan(&v)
	return v
}

func (a *app) setSetting(k, v string) error {
	return setSetting(a.db, k, v)
}

type execer interface {
	Exec(string, ...any) (sql.Result, error)
}

func setSetting(db execer, k, v string) error {
	_, err := db.Exec("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, v)
	return err
}

// rows zwraca wyniki zapytania jako mapy gotowe do JSON.
func (a *app) rows(q string, args ...any) ([]map[string]any, error) {
	r, err := a.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	cols, _ := r.Columns()
	out := []map[string]any{}
	for r.Next() {
		v, p := make([]any, len(cols)), make([]any, len(cols))
		for i := range v {
			p[i] = &v[i]
		}
		if err := r.Scan(p...); err != nil {
			return nil, err
		}
		m := map[string]any{}
		for i, c := range cols {
			m[c] = v[i]
		}
		out = append(out, m)
	}
	return out, r.Err()
}

func textValue(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case []byte:
		return string(v)
	default:
		return ""
	}
}

func dbInt(v any) int64 {
	n, _ := v.(int64)
	return n
}
