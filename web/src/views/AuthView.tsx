import React, { useEffect, useState } from 'react';
import { api, ApiError, type DemoLoginAccount } from '../api';
import { FridgeIcon } from '../components/Icons';
import { clearInviteCode, readInviteCode } from '../invite';

interface AuthViewProps {
  onSuccess: () => Promise<void>;
}

export const AuthView: React.FC<AuthViewProps> = ({ onSuccess }) => {
  const [code, setCode] = useState(readInviteCode);
  const [mode, setMode] = useState<'login' | 'join'>(code ? 'join' : 'login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [accounts, setAccounts] = useState<DemoLoginAccount[]>([]);

  useEffect(() => {
    void api.demoAccounts().then(({ accounts }) => setAccounts(accounts)).catch(() => undefined);
  }, []);

  useEffect(() => {
    clearInviteCode();
    // A link opened in this tab changes only the fragment, without a page load.
    const openInvite = () => {
      const invited = readInviteCode();
      if (!invited) return;
      setCode(invited);
      setMode('join');
      clearInviteCode();
    };
    window.addEventListener('hashchange', openInvite);
    return () => window.removeEventListener('hashchange', openInvite);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (mode === 'join' && password.length < 8) {
      setError('Hasło musi mieć co najmniej 8 znaków.');
      return;
    }
    await authenticate(() => mode === 'login'
      ? api.login(name.trim(), password)
      : api.join(name.trim(), password, code.trim()));
  }

  async function authenticate(action: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try {
      await action();
      await onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Nie udało się zalogować.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-panel">
        <div className="auth-brand">
          <div className="brand-mark">
            <FridgeIcon size={24} />
          </div>
          <div>
            <h1 className="auth-title">Domownik</h1>
            <p className="auth-sub">Wspólna lodówka, gotowanie i plan domu</p>
          </div>
        </div>

        <div className="segmented" role="tablist" aria-label="Logowanie lub dołączenie">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`seg-btn${mode === 'login' ? ' seg-btn--active' : ''}`}
            onClick={() => {
              setMode('login');
              setError('');
            }}
          >
            Zaloguj się
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'join'}
            className={`seg-btn${mode === 'join' ? ' seg-btn--active' : ''}`}
            onClick={() => {
              setMode('join');
              setError('');
            }}
          >
            Dołącz kodem domu
          </button>
        </div>

        {error && (
          <div className="banner banner--danger" role="alert">
            <span>{error}</span>
          </div>
        )}

        {mode === 'login' && accounts.length > 0 && (
          <section aria-label="Konta demo" className="stack-form">
            <strong>Wybierz domownika</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {accounts.map(({ id, name, role, color }) => (
                <button key={id} type="button" className="btn" disabled={busy}
                  onClick={() => void authenticate(() => api.demoLogin(id))}>
                  <span aria-hidden="true" style={{
                    display: 'inline-grid', placeItems: 'center', width: 26, height: 26,
                    borderRadius: '50%', color: '#fff', background: color,
                  }}>{name[0]}</span>
                  <span>{name} · {role}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <form className="stack-form" onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="auth-name">Imię</label>
            <input
              id="auth-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="username"
              autoCorrect="off"
              placeholder="np. Tomek"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="auth-pass">Hasło</label>
            <input
              id="auth-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'join' ? 'Minimum 8 znaków' : 'Twoje hasło'}
              required
            />
          </div>

          {mode === 'join' && (
            <div className="form-group">
              <label htmlFor="auth-code">Kod domu</label>
              <input
                id="auth-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Kod od domownika"
                required
              />
            </div>
          )}

          <button type="submit" className="btn btn--primary btn--full btn--lg" disabled={busy}>
            {busy
              ? 'Sprawdzanie…'
              : mode === 'login'
                ? 'Wejdź do domu'
                : 'Utwórz konto i dołącz'}
          </button>
        </form>
      </div>
    </main>
  );
};
