import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { CATEGORY_MAP } from '../constants';
import { formatPLN } from '../format';
import type { AppState, Category, ShoppingSuggestResult, SuggestedShoppingItem } from '../types';
import { PlusIcon, SparkIcon, TrashIcon } from '../components/Icons';

interface ShoppingViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export const ShoppingView: React.FC<ShoppingViewProps> = ({ state, onRefresh, onToast }) => {
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetInput, setBudgetInput] = useState(String(Math.round(state.budget / 100)));
  const [savingBudget, setSavingBudget] = useState(false);

  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newReason, setNewReason] = useState('');
  const [addingItem, setAddingItem] = useState(false);

  const [loadingSuggest, setLoadingSuggest] = useState(false);
  const [suggestions, setSuggestions] = useState<ShoppingSuggestResult | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const spentPct = state.budget > 0 ? Math.min(100, Math.round((state.spent / state.budget) * 100)) : 0;
  const overBudget = state.budget > 0 && state.spent > state.budget;
  const remaining = state.budget - state.spent;

  const categoryRows = useMemo(() => {
    const entries = Object.entries(state.spent_by_category).filter(([, v]) => v > 0);
    entries.sort((a, b) => b[1] - a[1]);
    const maxVal = entries[0]?.[1] ?? 1;
    return entries.map(([cat, amount]) => {
      const info = CATEGORY_MAP[cat as Category] ?? CATEGORY_MAP.inne;
      return {
        cat,
        label: info.label,
        amount,
        color: info.strokeColor,
        widthPct: Math.max(6, Math.round((amount / maxVal) * 100)),
      };
    });
  }, [state.spent_by_category]);

  async function saveBudget(e: React.FormEvent) {
    e.preventDefault();
    const zl = Number(budgetInput.replace(',', '.'));
    if (Number.isNaN(zl) || zl < 0) {
      onToast('Podaj poprawną kwotę budżetu.', 'error');
      return;
    }
    setSavingBudget(true);
    try {
      await api.patchSettings({ budget: Math.round(zl * 100) });
      await onRefresh();
      setEditingBudget(false);
      onToast('Zapisano miesięczny budżet.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zapisać budżetu.', 'error');
    } finally {
      setSavingBudget(false);
    }
  }

  async function handleAddManual(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setAddingItem(true);
    try {
      const priceGrosze = Math.max(0, Math.round((Number(newPrice.replace(',', '.')) || 0) * 100));
      await api.addShopping([{ name: newName.trim(), price: priceGrosze, reason: newReason.trim() }]);
      setNewName('');
      setNewPrice('');
      setNewReason('');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się dodać pozycji.', 'error');
    } finally {
      setAddingItem(false);
    }
  }

  async function changeItem(id: number, request: Promise<unknown>) {
    setBusyId(id);
    try {
      await request;
      await onRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zaktualizować listy.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSuggest() {
    setLoadingSuggest(true);
    try {
      const res = await api.suggestShopping();
      setSuggestions(res);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się pobrać propozycji.', 'error');
    } finally {
      setLoadingSuggest(false);
    }
  }

  async function acceptSuggestion(item: SuggestedShoppingItem, idx: number) {
    try {
      await api.addShopping([item]);
      setSuggestions((prev) =>
        prev ? { ...prev, items: prev.items.filter((_, i) => i !== idx) } : null
      );
      await onRefresh();
      onToast(`Dodano „${item.name}” do listy.`);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się dodać propozycji.', 'error');
    }
  }

  async function acceptAllSuggestions() {
    if (!suggestions || suggestions.items.length === 0) return;
    try {
      await api.addShopping(suggestions.items);
      setSuggestions(null);
      await onRefresh();
      onToast('Dodano wszystkie propozycje do listy zakupów.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się dodać propozycji.', 'error');
    }
  }

  return (
    <div className="view-calm">
      <div className="page-head">
        <h1 className="page-title">Zakupy i budżet</h1>
        <p className="page-sub">Wydatki z paragonów i wspólna lista zakupów</p>
      </div>

      <section className="section-block budget-box">
        <div className="budget-top">
          <div>
            <span className="budget-label">Wydane w tym miesiącu</span>
            <div className="budget-figure">{formatPLN(state.spent)}</div>
          </div>
          <div className="budget-right">
            {!editingBudget ? (
              <>
                <span className="budget-label">
                  {state.budget > 0 ? `Limit: ${formatPLN(state.budget)}` : 'Brak limitu'}
                </span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    setBudgetInput(String(Math.round(state.budget / 100)));
                    setEditingBudget(true);
                  }}
                >
                  Zmień budżet
                </button>
              </>
            ) : (
              <form className="budget-edit-form" onSubmit={saveBudget}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  aria-label="Budżet miesięczny w złotych"
                  className="budget-input"
                />
                <button type="submit" className="btn btn--primary btn--sm" disabled={savingBudget}>
                  Zapisz
                </button>
              </form>
            )}
          </div>
        </div>

        {state.budget > 0 && (
          <>
            <div className="progress-track" role="progressbar" aria-valuenow={spentPct} aria-valuemin={0} aria-valuemax={100}>
              <div
                className={`progress-fill${overBudget ? ' progress-fill--over' : ''}`}
                style={{ width: `${spentPct}%` }}
              />
            </div>
            <p className={`budget-note${overBudget ? ' budget-note--over' : ''}`}>
              {overBudget
                ? `Przekroczono budżet o ${formatPLN(Math.abs(remaining))}`
                : `Zostało ${formatPLN(remaining)} z miesięcznego limitu`}
            </p>
          </>
        )}

        {state.wasted > 0 && (
          <p className="budget-note">
            W tym miesiącu wyrzuciliście jedzenie za {formatPLN(state.wasted)}
          </p>
        )}

        {categoryRows.length > 0 && (
          <div className="cat-bars">
            {categoryRows.map((row) => (
              <div key={row.cat} className="cat-bar-row">
                <span className="cat-bar-name">{row.label}</span>
                <div className="cat-bar-track">
                  <div
                    className="cat-bar-fill"
                    style={{ width: `${row.widthPct}%`, backgroundColor: row.color }}
                  />
                </div>
                <span className="cat-bar-val">{formatPLN(row.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="section-block">
        <div className="section-row">
          <h2 className="section-heading">Lista zakupów</h2>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={loadingSuggest}
            onClick={handleSuggest}
          >
            <SparkIcon size={15} />
            <span>{loadingSuggest ? 'Myślę…' : 'Propozycje AI'}</span>
          </button>
        </div>

        {suggestions && (
          <div className="suggest-panel">
            <div className="suggest-head">
              <div>
                <strong>Propozycje na zakupy</strong>
                <span className="suggest-sub">
                  Dopasowane do pozostałego budżetu ({formatPLN(suggestions.left)})
                </span>
              </div>
              {suggestions.items.length > 1 && (
                <button type="button" className="btn btn--primary btn--sm" onClick={acceptAllSuggestions}>
                  Dodaj wszystkie
                </button>
              )}
            </div>
            {suggestions.items.length === 0 ? (
              <p className="hint-text">Wszystkie propozycje zostały dodane.</p>
            ) : (
              <div className="clean-list">
                {suggestions.items.map((item, idx) => (
                  <div key={idx} className="list-row">
                    <div className="list-row-main">
                      <div className="list-row-title">
                        {item.name} {item.price > 0 && <span className="muted-tag">~{formatPLN(item.price)}</span>}
                      </div>
                      {item.reason && <div className="list-row-sub">{item.reason}</div>}
                    </div>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => acceptSuggestion(item, idx)}
                    >
                      Dodaj
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <form className="quick-add-form" onSubmit={handleAddManual}>
          <input
            type="text"
            placeholder="Co trzeba kupić?"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
          />
          <input
            type="text"
            inputMode="decimal"
            placeholder="Cena zł"
            value={newPrice}
            onChange={(e) => setNewPrice(e.target.value)}
            className="quick-price"
          />
          <input
            type="text"
            placeholder="Powód (opcjonalnie)"
            value={newReason}
            onChange={(e) => setNewReason(e.target.value)}
            className="quick-reason"
          />
          <button type="submit" className="btn btn--primary" disabled={addingItem}>
            <PlusIcon size={18} />
            <span>Dodaj</span>
          </button>
        </form>

        {state.shopping.length === 0 ? (
          <div className="empty-inline">Lista zakupów jest pusta.</div>
        ) : (
          <div className="clean-list">
            {state.shopping.map((item) => (
              <div key={item.id} className={`list-row${item.done ? ' list-row--done' : ''}`}>
                <label className="shop-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(item.done)}
                    disabled={busyId === item.id}
                    onChange={(e) => changeItem(item.id, api.patchShopping(item.id, e.target.checked))}
                  />
                  <span className="list-row-main">
                    <span className="list-row-title">{item.name}</span>
                    {(item.reason || item.price > 0) && (
                      <span className="list-row-sub">
                        {[item.price > 0 ? formatPLN(item.price) : '', item.reason]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </span>
                </label>
                {item.done === 1 && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={busyId === item.id}
                    onClick={() => changeItem(item.id, api.shoppingToFridge(item.id))}
                  >
                    Do lodówki
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn icon-btn--muted"
                  disabled={busyId === item.id}
                  onClick={() => changeItem(item.id, api.deleteShopping(item.id))}
                  aria-label={`Usuń ${item.name}`}
                >
                  <TrashIcon size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
