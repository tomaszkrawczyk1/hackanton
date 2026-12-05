import React, { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { ALLERGENS } from '../constants';
import { formatDateTimeShort, urlBase64ToUint8Array, userInitial } from '../format';
import { inviteLink } from '../invite';
import type { AppState } from '../types';
import { Sheet } from './Sheet';

interface ProfileSheetProps {
  open: boolean;
  state: AppState;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export const ProfileSheet: React.FC<ProfileSheetProps> = ({
  open,
  state,
  onClose,
  onRefresh,
  onLogout,
  onToast,
}) => {
  const [diet, setDiet] = useState(state.me.diet);
  const [allergens, setAllergens] = useState<string[]>(state.me.allergens);
  const [icsUrl, setIcsUrl] = useState(state.me.ics_url);
  const [savingDiet, setSavingDiet] = useState(false);
  const [savingIcs, setSavingIcs] = useState(false);
  const [uploadingIcs, setUploadingIcs] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Fill the form only when the sheet opens: a state refresh while it is open must not wipe what is typed.
  useEffect(() => {
    if (open) {
      setDiet(state.me.diet);
      setAllergens(state.me.allergens);
      setIcsUrl(state.me.ics_url);
    }
  }, [open]);

  const feedFullUrl = new URL(state.me.feed, window.location.href).href;
  const hasDemo = state.users.some((u) => u.demo === 1);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingDiet(true);
    try {
      await api.patchMe({ diet: diet.trim(), allergens });
      await onRefresh();
      onToast('Zapisano dietę i alergeny.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zapisać profilu.', 'error');
    } finally {
      setSavingDiet(false);
    }
  }

  async function saveIcsLink(e: React.FormEvent) {
    e.preventDefault();
    setSavingIcs(true);
    try {
      await api.patchMe({ ics_url: icsUrl.trim() });
      await onRefresh();
      onToast(icsUrl.trim() ? 'Zapisano link kalendarza iCal.' : 'Odłączono link iCal.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zapisać linku iCal.', 'error');
    } finally {
      setSavingIcs(false);
    }
  }

  async function handleIcsFile(file: File | undefined) {
    if (!file) return;
    setUploadingIcs(true);
    try {
      const content = await file.text();
      const res = await api.uploadICS(content);
      await onRefresh();
      const count = res.count;
      const countLabel =
        typeof count === 'number'
          ? count === 1
            ? '1 wpis'
            : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
              ? `${count} wpisy`
              : `${count} wpisów`
          : null;
      onToast(countLabel ? `Zaimportowano ${countLabel} z pliku .ics.` : 'Zaimportowano plik .ics.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wgrać pliku .ics.', 'error');
    } finally {
      setUploadingIcs(false);
    }
  }

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      onToast('Ta przeglądarka nie obsługuje powiadomień push.', 'error');
      return;
    }
    if (!state.vapid) {
      onToast('Serwer nie udostępnia klucza powiadomień.', 'error');
      return;
    }
    setPushBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onToast('Powiadomienia zostały zablokowane w przeglądarce.', 'error');
        return;
      }
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(state.vapid),
      });
      await api.savePush(sub.toJSON());
      onToast('Powiadomienia push zostały włączone.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się włączyć powiadomień.', 'error');
    } finally {
      setPushBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`Skopiowano ${label}.`);
    } catch {
      onToast('Nie udało się skopiować do schowka.', 'error');
    }
  }

  async function handleDemo(load: boolean) {
    setDemoBusy(true);
    try {
      if (load) await api.loadDemo();
      else await api.dropDemo();
      await onRefresh();
      onToast(load ? 'Wczytano dane przykładowe.' : 'Usunięto dane przykładowe.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Operacja nie powiodła się.', 'error');
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Profil i dom" subtitle="Dieta, kalendarz, powiadomienia" wide>
      <div className="profile-header">
        <span className="mini-magnet mini-magnet--xl" style={{ backgroundColor: state.me.color }}>
          {userInitial(state.me.name)}
        </span>
        <div>
          <div className="profile-name">{state.me.name}</div>
          <div className="hint-text">Twój magnes w lodówce i kalendarzu</div>
        </div>
      </div>

      <form className="profile-section" onSubmit={saveProfile}>
        <h3 className="profile-section-title">Dieta i alergeny</h3>
        <div className="form-group">
          <label htmlFor="prof-diet">Dieta lub preferencje</label>
          <input
            id="prof-diet"
            type="text"
            placeholder="np. wegetariańska, bez laktozy, mniej ostro"
            value={diet}
            onChange={(e) => setDiet(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label>Alergeny (Kucharz odrzuca przepisy z tymi składnikami)</label>
          <div className="chip-row">
            {ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  className={`chip${active ? ' chip--active' : ''}`}
                  onClick={() => toggleAllergen(a)}
                  aria-pressed={active}
                >
                  {a}
                </button>
              );
            })}
          </div>
        </div>
        <button type="submit" className="btn btn--primary btn--sm" disabled={savingDiet}>
          {savingDiet ? 'Zapisywanie…' : 'Zapisz dietę i alergeny'}
        </button>
      </form>

      <div className="profile-section">
        <h3 className="profile-section-title">Kalendarz iCal</h3>
        <form className="stack-form" onSubmit={saveIcsLink}>
          <div className="form-group">
            <label htmlFor="prof-ics">Link iCal z zajęciami lub pracą (https:// lub webcal://)</label>
            <input
              id="prof-ics"
              type="url"
              placeholder="https://calendar.google.com/calendar/ical/..."
              value={icsUrl}
              onChange={(e) => setIcsUrl(e.target.value)}
            />
            {state.me.ics_error && (
              <p className="field-error">{state.me.ics_error}</p>
            )}
            {state.me.ics_at > 0 && !state.me.ics_error && (
              <p className="hint-text">Ostatnia synchronizacja: {formatDateTimeShort(state.me.ics_at)}</p>
            )}
          </div>
          <div className="inline-actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={savingIcs}>
              {savingIcs ? 'Synchronizuję…' : 'Zapisz link'}
            </button>
            <button
              type="button"
              className="text-btn"
              onClick={() => setShowInstructions((v) => !v)}
            >
              {showInstructions ? 'Ukryj instrukcję' : 'Skąd wziąć link (Google / Apple)?'}
            </button>
          </div>
        </form>

        {showInstructions && (
          <div className="instructions-box">
            <p>
              <strong>Google Kalendarz:</strong> Ustawienia → wybierz kalendarz → „Integruj kalendarz” → skopiuj „Tajny adres w formacie iCal”.
            </p>
            <p>
              <strong>Apple Kalendarz (iCloud):</strong> icloud.com/calendar → ikona udostępniania przy kalendarzu → włącz „Kalendarz publiczny” → skopiuj link `webcal://`.
            </p>
          </div>
        )}

        <div className="ics-upload-row">
          <input
            ref={fileRef}
            type="file"
            accept=".ics,text/calendar"
            className="sr-only"
            onChange={(e) => {
              handleIcsFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={uploadingIcs}
            onClick={() => fileRef.current?.click()}
          >
            {uploadingIcs ? 'Importuję…' : 'Wgraj plik .ics (np. plan z uczelni)'}
          </button>
        </div>

        <div className="copy-box">
          <div>
            <div className="copy-label">Twój kalendarz domu (do subskrypcji w telefonie)</div>
            <div className="copy-value">{feedFullUrl}</div>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => copyText(feedFullUrl, 'link do kalendarza domu')}
          >
            Kopiuj
          </button>
        </div>
      </div>

      <div className="profile-section">
        <h3 className="profile-section-title">Powiadomienia i zaproszenia</h3>
        <div className="inline-actions">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={pushBusy}
            onClick={enablePush}
          >
            {pushBusy ? 'Włączam…' : 'Włącz powiadomienia push'}
          </button>
        </div>

        <div className="copy-box">
          <div>
            <div className="copy-label">Kod zaproszenia do domu</div>
            <div className="copy-code">{state.invite}</div>
          </div>
          <div className="inline-actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => copyText(state.invite, 'kod domu')}
            >
              Kopiuj kod
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => copyText(inviteLink(state.invite), 'link z zaproszeniem')}
            >
              Kopiuj link
            </button>
          </div>
        </div>
      </div>

      <div className="profile-section">
        <h3 className="profile-section-title">Dane przykładowe i sesja</h3>
        <div className="inline-actions">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={demoBusy}
            onClick={() => handleDemo(true)}
          >
            Wczytaj dane przykładowe
          </button>
          {hasDemo && (
            <button
              type="button"
              className="btn btn--ghost-danger btn--sm"
              disabled={demoBusy}
              onClick={() => handleDemo(false)}
            >
              Usuń dane przykładowe
            </button>
          )}
        </div>

        <div className="logout-row">
          <button type="button" className="btn btn--ghost-danger" onClick={onLogout}>
            Wyloguj się
          </button>
        </div>
      </div>
    </Sheet>
  );
};
