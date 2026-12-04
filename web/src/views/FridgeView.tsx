import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { CATEGORIES, CATEGORY_MAP } from '../constants';
import { daysDiff, formatExpiryLabel, formatPLN, userInitial } from '../format';
import type { AppState, Category, HouseholdUser, Product } from '../types';
import { ContainerVisual } from '../components/ContainerVisual';
import { CameraIcon, LockIcon, PlusIcon, TrashIcon } from '../components/Icons';
import { ReceiptScanSheet } from '../components/ReceiptScanSheet';
import { Sheet } from '../components/Sheet';

interface FridgeViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type ShelfKey = 'urgent' | 'soon' | 'fresh' | 'chem';

interface ShelfGroup {
  key: ShelfKey;
  title: string;
  hint: string;
  items: Product[];
}

export const FridgeView: React.FC<FridgeViewProps> = ({ state, onRefresh, onToast }) => {
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const usersById = useMemo(() => {
    const map = new Map<number, HouseholdUser>();
    for (const u of state.users) map.set(u.id, u);
    return map;
  }, [state.users]);

  const shelves = useMemo<ShelfGroup[]>(() => {
    const urgent: Product[] = [];
    const soon: Product[] = [];
    const fresh: Product[] = [];
    const chem: Product[] = [];

    for (const p of state.products) {
      if (p.category === 'chemia') {
        chem.push(p);
        continue;
      }
      const diff = daysDiff(p.effective, state.today);
      if (diff !== null && diff <= 0) {
        urgent.push(p);
      } else if (diff !== null && diff <= 7) {
        soon.push(p);
      } else {
        fresh.push(p);
      }
    }

    const byDate = (a: Product, b: Product) => {
      if (!a.effective && !b.effective) return a.name.localeCompare(b.name, 'pl');
      if (!a.effective) return 1;
      if (!b.effective) return -1;
      return a.effective.localeCompare(b.effective);
    };

    urgent.sort(byDate);
    soon.sort(byDate);
    fresh.sort(byDate);
    chem.sort((a, b) => a.name.localeCompare(b.name, 'pl'));

    return [
      { key: 'urgent', title: 'Zjedz dziś lub po terminie', hint: 'Najwyższy priorytet', items: urgent },
      { key: 'soon', title: 'W tym tygodniu', hint: 'Do 7 dni', items: soon },
      { key: 'fresh', title: 'Później', hint: 'Zapas i dłuższy termin', items: fresh },
      { key: 'chem', title: 'Chemia i dom', hint: 'Osobna półka', items: chem },
    ];
  }, [state.products, state.today]);

  const urgentCount = shelves[0].items.length;
  const totalCount = state.products.length;

  function pluralPl(n: number, one: string, few: string, many: string): string {
    const abs = Math.abs(n);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (abs === 1) return `${n} ${one}`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
    return `${n} ${many}`;
  }

  return (
    <div className="view-fridge">
      <div className="fridge-toolbar">
        <div className="fridge-summary">
          <h1 className="page-title">Lodówka</h1>
          <p className="page-sub">
            {totalCount === 0
              ? 'Pusto — zeskanuj pierwszy paragon'
              : urgentCount > 0
                ? `${pluralPl(totalCount, 'produkt', 'produkty', 'produktów')}, w tym ${pluralPl(urgentCount, 'pilny', 'pilne', 'pilnych')}`
                : `${pluralPl(totalCount, 'produkt', 'produkty', 'produktów')}, wszystko świeże`}
          </p>
        </div>
        <div className="fridge-actions">
          <button type="button" className="btn btn--primary" onClick={() => setScanOpen(true)}>
            <CameraIcon size={18} />
            <span>Skanuj paragon</span>
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => setAddOpen(true)}>
            <PlusIcon size={18} />
            <span>Dodaj</span>
          </button>
        </div>
      </div>

      {totalCount === 0 ? (
        <div className="fridge-cabinet fridge-cabinet--empty">
          <div className="fridge-led" aria-hidden="true" />
          <div className="empty-state">
            <p className="empty-title">W lodówce jeszcze nic nie stoi</p>
            <p className="empty-desc">
              Zrób zdjęcie paragonu albo dodaj produkt ręcznie. Daty ważności podpowiemy automatycznie.
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn--primary" onClick={() => setScanOpen(true)}>
                <CameraIcon size={18} />
                <span>Skanuj paragon</span>
              </button>
              <button type="button" className="btn btn--secondary" onClick={() => setAddOpen(true)}>
                <PlusIcon size={18} />
                <span>Dodaj ręcznie</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <section className="fridge-cabinet" aria-label="Wnętrze lodówki">
          <div className="fridge-led" aria-hidden="true" />
          {shelves.map((shelf) => {
            if (shelf.items.length === 0 && shelf.key === 'chem') return null;
            return (
              <div key={shelf.key} className={`fridge-shelf fridge-shelf--${shelf.key}`}>
                <div className="shelf-head">
                  <span className={`shelf-dot shelf-dot--${shelf.key}`} aria-hidden="true" />
                  <h2 className="shelf-title">{shelf.title}</h2>
                  <span className="shelf-count">{shelf.items.length}</span>
                </div>

                {shelf.items.length === 0 ? (
                  <p className="shelf-empty-note">Brak produktów na tej półce.</p>
                ) : (
                  <div className="shelf-items">
                    {shelf.items.map((product) => {
                      const owner = product.owner_id ? usersById.get(product.owner_id) : null;
                      const isLocked = Boolean(product.locked && owner);
                      const expiryText = formatExpiryLabel(product.effective, state.today, product.estimated);
                      return (
                        <button
                          key={product.id}
                          type="button"
                          className={`fridge-item${isLocked ? ' fridge-item--locked' : ''}`}
                          onClick={() => setSelectedProduct(product)}
                        >
                          <div className="fridge-item-stage">
                            <ContainerVisual
                              category={product.category}
                              leftPct={product.left_pct}
                              locked={isLocked}
                              opened={Boolean(product.opened)}
                              urgency={shelf.key}
                            />
                            {owner && (
                              <span
                                className="owner-magnet"
                                style={{ backgroundColor: owner.color }}
                                title={`Właściciel: ${owner.name}`}
                              >
                                {userInitial(owner.name)}
                              </span>
                            )}
                            {isLocked && (
                              <span className="lock-pill" title={`Nie ruszać (${owner?.name})`}>
                                <LockIcon size={11} />
                                <span>Nie ruszać</span>
                              </span>
                            )}
                            {product.left_pct < 100 && (
                              <span className="pct-pill">{product.left_pct}%</span>
                            )}
                          </div>
                          <span className="fridge-item-name">{product.name}</span>
                          <span className={`fridge-item-meta fridge-item-meta--${shelf.key}`}>
                            {expiryText}
                            {product.opened ? ' · otw.' : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="glass-ledge" aria-hidden="true" />
              </div>
            );
          })}
        </section>
      )}

      {selectedProduct && (
        <ProductDetailSheet
          key={selectedProduct.id}
          product={selectedProduct}
          state={state}
          usersById={usersById}
          onClose={() => setSelectedProduct(null)}
          onSaved={async (msg) => {
            setSelectedProduct(null);
            await onRefresh();
            onToast(msg);
          }}
          onError={(msg) => onToast(msg, 'error')}
        />
      )}

      <AddProductSheet
        open={addOpen}
        users={state.users}
        meId={state.me.id}
        onClose={() => setAddOpen(false)}
        onSaved={async () => {
          setAddOpen(false);
          await onRefresh();
          onToast('Dodano produkt do lodówki.');
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      <ReceiptScanSheet
        open={scanOpen}
        users={state.users}
        today={state.today}
        onClose={() => setScanOpen(false)}
        onSaved={async (count) => {
          setScanOpen(false);
          await onRefresh();
          onToast(`Zapisano ${count} produktów z paragonu.`);
        }}
        onError={(msg) => onToast(msg, 'error')}
      />
    </div>
  );
};

interface ProductDetailSheetProps {
  product: Product;
  state: AppState;
  usersById: Map<number, HouseholdUser>;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}

const ProductDetailSheet: React.FC<ProductDetailSheetProps> = ({
  product,
  state,
  usersById,
  onClose,
  onSaved,
  onError,
}) => {
  const [leftPct, setLeftPct] = useState(product.left_pct);
  const [opened, setOpened] = useState(Boolean(product.opened));
  const [expiry, setExpiry] = useState(product.expiry);
  const [ownerId, setOwnerId] = useState<number | null>(product.owner_id);
  const [locked, setLocked] = useState(Boolean(product.locked));
  const [busy, setBusy] = useState(false);

  const owner = product.owner_id ? usersById.get(product.owner_id) : null;
  const blockedByOther = Boolean(product.locked && product.owner_id && product.owner_id !== state.me.id);
  const catInfo = CATEGORY_MAP[product.category] ?? CATEGORY_MAP.inne;

  async function saveChanges() {
    setBusy(true);
    try {
      const patch: Parameters<typeof api.patchProduct>[1] = {};
      if (leftPct !== product.left_pct) patch.left_pct = leftPct;
      if (opened !== Boolean(product.opened)) patch.opened = opened;
      if (expiry !== product.expiry && expiry) patch.expiry = expiry;
      if (ownerId !== product.owner_id) patch.owner_id = ownerId;
      if (locked !== Boolean(product.locked)) patch.locked = ownerId ? locked : false;

      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }

      await api.patchProduct(product.id, patch);
      await onSaved('Zapisano zmiany produktu.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się zapisać zmian.');
    } finally {
      setBusy(false);
    }
  }

  async function markStatus(status: 'used' | 'trashed') {
    setBusy(true);
    try {
      await api.patchProduct(product.id, { status });
      await onSaved(status === 'used' ? 'Oznaczono jako zużyte.' : 'Oznaczono jako wyrzucone.');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się zaktualizować produktu.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMistake() {
    setBusy(true);
    try {
      await api.deleteProduct(product.id);
      await onSaved('Usunięto produkt (pomyłka).');
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się usunąć produktu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={product.name}
      subtitle={`${catInfo.label}${product.qty ? ` · ${product.qty}` : ''}${product.price > 0 ? ` · ${formatPLN(product.price)}` : ''}`}
    >
      {blockedByOther && (
        <div className="banner banner--danger">
          <LockIcon size={16} />
          <span>Nie ruszać! Właściciel: {owner?.name ?? 'inny domownik'}. Tylko właściciel może zmieniać ten produkt.</span>
        </div>
      )}

      <div className="detail-meta-row">
        <div className="detail-pill">
          <span>Obowiązujący termin:</span>
          <strong>{product.effective ? formatExpiryLabel(product.effective, state.today, product.estimated) : 'brak'}</strong>
        </div>
        {product.estimated === 1 && product.expiry && (
          <span className="estimated-tag">Data szacowana</span>
        )}
      </div>

      <div className="form-group">
        <div className="label-row">
          <label htmlFor="prod-left-range">Ile zostało</label>
          <strong>{leftPct}%</strong>
        </div>
        <input
          id="prod-left-range"
          type="range"
          min={0}
          max={100}
          step={5}
          value={leftPct}
          disabled={blockedByOther || busy}
          onChange={(e) => setLeftPct(Number(e.target.value))}
        />
        <div className="chip-row">
          {[100, 75, 50, 25, 0].map((v) => (
            <button
              key={v}
              type="button"
              className={`chip${leftPct === v ? ' chip--active' : ''}`}
              disabled={blockedByOther || busy}
              onClick={() => setLeftPct(v)}
            >
              {v === 0 ? 'Koniec (0%)' : `${v}%`}
            </button>
          ))}
        </div>
      </div>

      <div className="form-row-2">
        <div className="form-group">
          <label htmlFor="prod-expiry">Data ważności</label>
          <input
            id="prod-expiry"
            type="date"
            value={expiry}
            disabled={blockedByOther || busy}
            onChange={(e) => setExpiry(e.target.value)}
          />
        </div>

        <div className="form-group">
          <label>Stan opakowania</label>
          <button
            type="button"
            className={`toggle-btn${opened ? ' toggle-btn--on' : ''}`}
            disabled={blockedByOther || busy}
            onClick={() => setOpened((v) => !v)}
          >
            {opened ? 'Otwarte' : 'Zamknięte'}
          </button>
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="prod-owner">Właściciel</label>
        <select
          id="prod-owner"
          value={ownerId ?? ''}
          disabled={blockedByOther || busy}
          onChange={(e) => {
            const val = e.target.value ? Number(e.target.value) : null;
            setOwnerId(val);
            if (!val) setLocked(false);
          }}
        >
          <option value="">Wspólne</option>
          {state.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </div>

      {ownerId !== null && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={locked}
            disabled={blockedByOther || busy}
            onChange={(e) => setLocked(e.target.checked)}
          />
          <span>Nie ruszać (zablokuj przed innymi domownikami)</span>
        </label>
      )}

      {!blockedByOther && (
        <>
          <button
            type="button"
            className="btn btn--primary btn--full"
            disabled={busy}
            onClick={saveChanges}
          >
            {busy ? 'Zapisywanie…' : 'Zapisz zmiany'}
          </button>

          <div className="detail-danger-grid">
            <button
              type="button"
              className="btn btn--secondary"
              disabled={busy}
              onClick={() => markStatus('used')}
            >
              Zużyte
            </button>
            <button
              type="button"
              className="btn btn--warn"
              disabled={busy}
              onClick={() => markStatus('trashed')}
            >
              Wyrzucone
            </button>
          </div>

          <button
            type="button"
            className="btn btn--ghost-danger btn--full"
            disabled={busy}
            onClick={deleteMistake}
          >
            <TrashIcon size={15} />
            <span>Usuń pomyłkę (znika też z budżetu)</span>
          </button>
        </>
      )}
    </Sheet>
  );
};

interface AddProductSheetProps {
  open: boolean;
  users: HouseholdUser[];
  meId: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}

const AddProductSheet: React.FC<AddProductSheetProps> = ({
  open,
  users,
  onClose,
  onSaved,
  onError,
}) => {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [expiry, setExpiry] = useState('');
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      onError('Podaj nazwę produktu.');
      return;
    }
    setBusy(true);
    try {
      await api.addProduct({
        name: name.trim(),
        qty: qty.trim(),
        category: category || undefined,
        expiry: expiry || undefined,
        owner_id: ownerId,
        locked: ownerId ? locked : false,
      });
      setName('');
      setQty('');
      setCategory('');
      setExpiry('');
      setOwnerId(null);
      setLocked(false);
      await onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się dodać produktu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Dodaj produkt" subtitle="Pustą kategorię i datę serwer przewidzi sam.">
      <form className="stack-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="add-name">Nazwa</label>
          <input
            id="add-name"
            type="text"
            placeholder="np. Twaróg półtłusty"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="add-qty">Ilość</label>
            <input
              id="add-qty"
              type="text"
              placeholder="np. 250 g"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="add-cat">Kategoria</label>
            <select
              id="add-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category | '')}
            >
              <option value="">Przewidź automatycznie</option>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="add-exp">Data ważności</label>
            <input
              id="add-exp"
              type="date"
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label htmlFor="add-owner">Właściciel</label>
            <select
              id="add-owner"
              value={ownerId ?? ''}
              onChange={(e) => {
                const v = e.target.value ? Number(e.target.value) : null;
                setOwnerId(v);
                if (!v) setLocked(false);
              }}
            >
              <option value="">Wspólne</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {ownerId !== null && (
          <label className="check-row">
            <input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />
            <span>Nie ruszać</span>
          </label>
        )}

        <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
          {busy ? 'Dodawanie…' : 'Dodaj do lodówki'}
        </button>
      </form>
    </Sheet>
  );
};
