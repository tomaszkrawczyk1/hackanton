import React, { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { CATEGORIES } from '../constants';
import { formatFloatPLN, resizeReceiptImage } from '../format';
import type { Category, HouseholdUser, ReceiptScanResult } from '../types';
import { CameraIcon, LockIcon } from './Icons';
import { Sheet } from './Sheet';

interface ReceiptScanSheetProps {
  open: boolean;
  users: HouseholdUser[];
  today: string;
  onClose: () => void;
  onSaved: (count: number) => Promise<void>;
  onError: (msg: string) => void;
}

interface EditableItem {
  key: number;
  selected: boolean;
  name: string;
  qty: string;
  price: string;
  category: Category;
  expiry: string;
  estimated: boolean;
  owner_id: number | null;
  locked: boolean;
}

export const ReceiptScanSheet: React.FC<ReceiptScanSheetProps> = ({
  open,
  users,
  today,
  onClose,
  onSaved,
  onError,
}) => {
  const [step, setStep] = useState<'pick' | 'scanning' | 'review'>('pick');
  const [elapsed, setElapsed] = useState(0);
  const [store, setStore] = useState('');
  const [date, setDate] = useState(today);
  const [total, setTotal] = useState(0);
  const [match, setMatch] = useState(true);
  const [items, setItems] = useState<EditableItem[]>([]);
  const [saving, setSaving] = useState(false);

  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setStep('pick');
      setElapsed(0);
      setItems([]);
      setSaving(false);
    }
  }, [open]);

  useEffect(() => {
    if (step !== 'scanning') return;
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [step]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setStep('scanning');
    setElapsed(0);
    try {
      const resized = await resizeReceiptImage(file, 1800);
      const result: ReceiptScanResult = await api.scanReceipt(resized);
      setStore(result.store || '');
      setDate(result.date || today);
      setTotal(result.total || 0);
      setMatch(result.match);
      setItems(
        result.items.map((it, idx) => ({
          key: idx,
          selected: !it.skip,
          name: it.name,
          qty: it.qty,
          price: String(it.price ?? 0),
          category: it.category || 'inne',
          expiry: it.expiry || '',
          estimated: true,
          owner_id: null,
          locked: false,
        }))
      );
      setStep('review');
    } catch (err) {
      setStep('pick');
      onError(err instanceof ApiError ? err.message : 'Nie udało się odczytać paragonu.');
    }
  }

  function updateItem(key: number, patch: Partial<EditableItem>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  async function handleSave() {
    const chosen = items.filter((i) => i.selected && i.name.trim());
    if (chosen.length === 0) {
      onError('Zaznacz przynajmniej jeden produkt.');
      return;
    }
    setSaving(true);
    try {
      await api.saveReceipt({
        store: store.trim(),
        date: date || today,
        items: chosen.map((it) => ({
          name: it.name.trim(),
          qty: it.qty.trim(),
          price: Number(it.price.replace(',', '.')) || 0,
          category: it.category,
          expiry: it.expiry,
          estimated: it.estimated,
          owner_id: it.owner_id,
          locked: it.owner_id ? it.locked : false,
        })),
      });
      await onSaved(chosen.length);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się zapisać paragonu.');
    } finally {
      setSaving(false);
    }
  }

  const selectedCount = items.filter((i) => i.selected).length;
  const selectedSum = items
    .filter((i) => i.selected)
    .reduce((acc, i) => acc + (Number(i.price.replace(',', '.')) || 0), 0);

  return (
    <Sheet
      open={open}
      onClose={step === 'scanning' ? () => {} : onClose}
      title="Skan paragonu"
      subtitle={
        step === 'pick'
          ? 'Zdjęcie zmniejszymy przed wysłaniem.'
          : step === 'scanning'
            ? 'Rozpoznawanie pozycji i dat ważności'
            : `${selectedCount} z ${items.length} pozycji zaznaczonych`
      }
      wide={step === 'review'}
    >
      {step === 'pick' && (
        <div className="scan-pick">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn--primary btn--full btn--lg"
            onClick={() => cameraRef.current?.click()}
          >
            <CameraIcon size={20} />
            <span>Zrób zdjęcie aparatem</span>
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--full btn--lg"
            onClick={() => fileRef.current?.click()}
          >
            <span>Wybierz zdjęcie z galerii / pliku</span>
          </button>
          <p className="hint-text">
            Ułóż paragon płasko w dobrym świetle. Analiza trwa zwykle 10–60 sekund.
          </p>
        </div>
      )}

      {step === 'scanning' && (
        <div className="scan-waiting">
          <div className="spinner" aria-hidden="true" />
          <p className="scan-waiting-title">Odczytuję paragon…</p>
          <p className="hint-text">
            Sprawdzam produkty, ceny i szacuję daty ważności. To może potrwać do 60 sekund.
          </p>
          <div className="scan-timer">Minęło {elapsed} s</div>
        </div>
      )}

      {step === 'review' && (
        <div className="scan-review">
          {!match && (
            <div className="banner banner--warn">
              <span>
                Suma pozycji z paragonu nie zgadza się z kwotą końcową ({formatFloatPLN(total)}). Sprawdź ceny przed zapisem.
              </span>
            </div>
          )}

          <div className="form-row-2">
            <div className="form-group">
              <label htmlFor="rec-store">Sklep</label>
              <input
                id="rec-store"
                type="text"
                value={store}
                onChange={(e) => setStore(e.target.value)}
                placeholder="np. Biedronka"
              />
            </div>
            <div className="form-group">
              <label htmlFor="rec-date">Data zakupów</label>
              <input
                id="rec-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>

          <div className="scan-list">
            {items.map((item) => (
              <div
                key={item.key}
                className={`scan-item${item.selected ? '' : ' scan-item--unchecked'}`}
              >
                <div className="scan-item-top">
                  <label className="scan-check">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) => updateItem(item.key, { selected: e.target.checked })}
                    />
                    <span className="sr-only">Uwzględnij pozycję</span>
                  </label>
                  <input
                    type="text"
                    className="scan-name-input"
                    value={item.name}
                    onChange={(e) => updateItem(item.key, { name: e.target.value })}
                    aria-label="Nazwa produktu"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    className="scan-price-input"
                    value={item.price}
                    onChange={(e) => updateItem(item.key, { price: e.target.value })}
                    aria-label="Cena w złotych"
                  />
                </div>

                {item.selected && (
                  <div className="scan-item-grid">
                    <select
                      value={item.category}
                      onChange={(e) => updateItem(item.key, { category: e.target.value as Category })}
                      aria-label="Kategoria"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>

                    <div className="scan-date-wrap">
                      <input
                        type="date"
                        value={item.expiry}
                        onChange={(e) =>
                          updateItem(item.key, { expiry: e.target.value, estimated: false })
                        }
                        aria-label="Data ważności"
                      />
                      {item.estimated && item.expiry && (
                        <span className="estimated-mini">szac.</span>
                      )}
                    </div>

                    <select
                      value={item.owner_id ?? ''}
                      onChange={(e) => {
                        const v = e.target.value ? Number(e.target.value) : null;
                        updateItem(item.key, { owner_id: v, locked: v ? item.locked : false });
                      }}
                      aria-label="Właściciel"
                    >
                      <option value="">Wspólne</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className={`lock-toggle${item.locked ? ' lock-toggle--on' : ''}`}
                      disabled={!item.owner_id}
                      title={item.owner_id ? 'Nie ruszać' : 'Wybierz właściciela, aby zablokować'}
                      onClick={() => updateItem(item.key, { locked: !item.locked })}
                    >
                      <LockIcon size={13} />
                      <span>Nie ruszać</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="scan-footer">
            <div className="scan-sum">
              Zaznaczone: <strong>{formatFloatPLN(selectedSum)}</strong>
            </div>
            <button
              type="button"
              className="btn btn--primary"
              disabled={saving || selectedCount === 0}
              onClick={handleSave}
            >
              {saving ? 'Zapisywanie…' : `Zapisz (${selectedCount})`}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
};
