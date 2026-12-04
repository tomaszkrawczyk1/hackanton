import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { EQUIPMENT_OPTIONS } from '../constants';
import { formatDateTimeShort, formatRelativeTime, userInitial } from '../format';
import type { AppState, Recipe, RecipesResult } from '../types';
import { CheckIcon, EquipmentSvg, SparkIcon } from '../components/Icons';
import { Sheet } from '../components/Sheet';

interface ChefViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export const ChefView: React.FC<ChefViewProps> = ({ state, onRefresh, onToast }) => {
  const defaultEaters = useMemo(() => {
    const homeIds = state.users.filter((u) => u.status === 'home').map((u) => u.id);
    return homeIds.length > 0 ? homeIds : [state.me.id];
  }, [state.users, state.me.id]);

  const [pickedEaters, setPickedEaters] = useState<number[] | null>(null);
  const [wish, setWish] = useState('');
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [result, setResult] = useState<RecipesResult | null>(null);
  const [findingDinner, setFindingDinner] = useState(false);
  const [dinner, setDinner] = useState<{ eaters: number[]; start: number } | null>(null);
  const [savingEq, setSavingEq] = useState(false);
  const [cookingRecipe, setCookingRecipe] = useState<Recipe | null>(null);
  const [eatingId, setEatingId] = useState<number | null>(null);
  const [listedRecipes, setListedRecipes] = useState<Recipe[]>([]);

  const usersById = useMemo(() => new Map(state.users.map((u) => [u.id, u])), [state.users]);
  const eaters = (pickedEaters ?? defaultEaters).filter((id) => usersById.has(id));
  const productsById = useMemo(() => new Map(state.products.map((p) => [p.id, p])), [state.products]);

  function toggleEater(id: number) {
    setPickedEaters(eaters.includes(id) ? eaters.filter((x) => x !== id) : [...eaters, id]);
  }

  async function toggleEquipment(eqId: string) {
    const next = state.equipment.includes(eqId)
      ? state.equipment.filter((x) => x !== eqId)
      : [...state.equipment, eqId];
    setSavingEq(true);
    try {
      await api.patchSettings({ equipment: next });
      await onRefresh();
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zapisać urządzeń.', 'error');
    } finally {
      setSavingEq(false);
    }
  }

  async function proposeRecipes(at = 0) {
    if (eaters.length === 0) {
      onToast('Wybierz przynajmniej jedną osobę.', 'error');
      return;
    }
    setLoadingRecipes(true);
    try {
      const res = await api.getRecipes(eaters, wish.trim(), at);
      setResult(res);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wygenerować przepisów.', 'error');
    } finally {
      setLoadingRecipes(false);
    }
  }

  async function planDinner() {
    setFindingDinner(true);
    try {
      const { start } = await api.findDinner(eaters);
      setDinner({ eaters, start });
      if (start) await proposeRecipes(start);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się znaleźć terminu.', 'error');
    } finally {
      setFindingDinner(false);
    }
  }

  async function addMissing(recipe: Recipe) {
    // Marked before the request, so a double tap cannot add the items twice.
    setListedRecipes((prev) => [...prev, recipe]);
    try {
      await api.addShopping(recipe.missing.map((name) => ({ name, price: 0, reason: recipe.title })));
      await onRefresh();
    } catch (err) {
      setListedRecipes((prev) => prev.filter((r) => r !== recipe));
      onToast(err instanceof ApiError ? err.message : 'Nie udało się dodać składników.', 'error');
    }
  }

  async function handleEaten(mealId: number) {
    setEatingId(mealId);
    try {
      await api.deleteMeal(mealId);
      await onRefresh();
      onToast('Oznaczono jako zjedzone.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się usunąć dania.', 'error');
    } finally {
      setEatingId(null);
    }
  }

  return (
    <div className="view-calm">
      <div className="page-head">
        <h1 className="page-title">Kucharz</h1>
        <p className="page-sub">Przepisy z tego, co trzeba zjeść najpierw</p>
      </div>

      {state.meals.length > 0 && (
        <section className="section-block">
          <h2 className="section-heading">Gotowe w lodówce</h2>
          <div className="clean-list">
            {state.meals.map((meal) => {
              const author = meal.by_id ? usersById.get(meal.by_id) : null;
              return (
                <div key={meal.id} className="list-row">
                  <div className="list-row-main">
                    <div className="list-row-title">{meal.title}</div>
                    <div className="list-row-sub">
                      {author ? `Ugotował(a): ${author.name}` : 'Gotowe danie'}
                      {meal.created ? `, ${formatRelativeTime(meal.created)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={eatingId === meal.id}
                    onClick={() => handleEaten(meal.id)}
                  >
                    {eatingId === meal.id ? 'Usuwam…' : 'Zjedzone'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <form
        className="section-block chef-form"
        onSubmit={(e) => {
          e.preventDefault();
          proposeRecipes();
        }}
      >
        <div className="form-group">
          <label>Kto je?</label>
          <div className="eater-grid">
            {state.users.map((u) => {
              const active = eaters.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  className={`eater-pill${active ? ' eater-pill--active' : ''}`}
                  onClick={() => toggleEater(u.id)}
                >
                  <span className="mini-magnet" style={{ backgroundColor: u.color }}>
                    {userInitial(u.name)}
                  </span>
                  <span className="eater-info">
                    <span className="eater-name">{u.name}</span>
                    {(u.diet || u.allergens.length > 0) && (
                      <span className="eater-diet">
                        {[u.diet, u.allergens.length ? `bez: ${u.allergens.join(', ')}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </span>
                  {active && <CheckIcon size={15} className="eater-check" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-group">
          <label>Dostępne urządzenia w kuchni</label>
          <div className="equipment-grid">
            {EQUIPMENT_OPTIONS.map((eq) => {
              const active = state.equipment.includes(eq.id);
              return (
                <button
                  key={eq.id}
                  type="button"
                  className={`eq-tile${active ? ' eq-tile--active' : ''}`}
                  disabled={savingEq}
                  onClick={() => toggleEquipment(eq.id)}
                  aria-pressed={active}
                >
                  <EquipmentSvg id={eq.id} size={24} />
                  <span>{eq.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="chef-wish">Na co masz ochotę? (opcjonalnie)</label>
          <input
            id="chef-wish"
            type="text"
            placeholder="np. coś szybkiego w 20 minut, zupa, makaron…"
            value={wish}
            onChange={(e) => setWish(e.target.value)}
            enterKeyHint="search"
          />
        </div>

        <button type="submit" className="btn btn--primary btn--full" disabled={loadingRecipes || findingDinner}>
          <SparkIcon size={17} />
          <span>{loadingRecipes ? 'Szukam przepisów (do 60 s)…' : 'Zaproponuj przepisy'}</span>
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--full"
          disabled={loadingRecipes || findingDinner}
          onClick={planDinner}
        >
          Zaplanuj wspólną kolację
        </button>

        {/* A changed choice of eaters makes the found time outdated. */}
        {dinner?.eaters.join() === eaters.join() && (
          <div className={`banner ${dinner.start ? 'banner--info' : 'banner--warn'}`} role="status">
            <span>
              {dinner.start
                ? `Najbliższa pora, gdy wszyscy wybrani są w domu: ${formatDateTimeShort(dinner.start)}`
                : 'W ciągu 7 dni nie ma wspólnej wolnej godziny między 16:00 a 21:00.'}
            </span>
          </div>
        )}
      </form>

      {result && (
        <section className="section-block">
          {result.rejected > 0 && (
            <div className="banner banner--warn">
              <span>
                Kontrola alergenów odrzuciła {result.rejected}{' '}
                {result.rejected === 1 ? 'przepis' : result.rejected < 5 ? 'przepisy' : 'przepisów'} ze względu na uczulenia wybranych osób.
              </span>
            </div>
          )}

          {result.recipes.length === 0 ? (
            <div className="empty-inline">
              Brak pasujących przepisów dla tych ustawień. Spróbuj zmienić życzenie lub dodać produkty do lodówki.
            </div>
          ) : (
            <div className="recipe-list">
              {result.recipes.map((rec, idx) => (
                <article key={idx} className="recipe-block">
                  <div className="recipe-head">
                    <div>
                      <h3 className="recipe-title">{rec.title}</h3>
                      <p className="recipe-meta">
                        {rec.minutes} min · {rec.portions} {rec.portions === 1 ? 'porcja' : rec.portions < 5 ? 'porcje' : 'porcji'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => setCookingRecipe(rec)}
                    >
                      Ugotowane
                    </button>
                  </div>

                  {rec.note && (
                    <div className="banner banner--info recipe-note">
                      <span>{rec.note}</span>
                    </div>
                  )}

                  {rec.uses.length > 0 && (
                    <div className="recipe-tags">
                      <span className="tag-label">Z lodówki:</span>
                      {rec.uses.map((u) => (
                        <span key={u.id} className="tag tag--have">
                          {u.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {rec.missing.length > 0 && (
                    <div className="recipe-tags">
                      <span className="tag-label">Brakuje:</span>
                      {rec.missing.map((m, i) => (
                        <span key={i} className="tag tag--miss">
                          {m}
                        </span>
                      ))}
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={listedRecipes.includes(rec)}
                        onClick={() => addMissing(rec)}
                      >
                        {listedRecipes.includes(rec) ? 'Na liście zakupów' : 'Dodaj do zakupów'}
                      </button>
                    </div>
                  )}

                  <ol className="recipe-steps">
                    {rec.steps.map((step, sIdx) => (
                      <li key={sIdx}>{step}</li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {cookingRecipe && (
        <CookedSheet
          recipe={cookingRecipe}
          productsById={productsById}
          onClose={() => setCookingRecipe(null)}
          onSaved={async () => {
            setCookingRecipe(null);
            await onRefresh();
            onToast('Zapisano ugotowane danie i zaktualizowano lodówkę.');
          }}
          onError={(msg) => onToast(msg, 'error')}
        />
      )}
    </div>
  );
};

interface CookedSheetProps {
  recipe: Recipe;
  productsById: Map<number, AppState['products'][number]>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}

const CookedSheet: React.FC<CookedSheetProps> = ({
  recipe,
  productsById,
  onClose,
  onSaved,
  onError,
}) => {
  const [title, setTitle] = useState(recipe.title);
  const [remaining, setRemaining] = useState<Record<number, number>>(() => {
    const init: Record<number, number> = {};
    for (const u of recipe.uses) {
      const prod = productsById.get(u.id);
      init[u.id] = prod ? Math.max(0, prod.left_pct - 50) : 0;
    }
    return init;
  });
  const [busy, setBusy] = useState(false);

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const uses = recipe.uses
        .filter((u) => productsById.has(u.id))
        .map((u) => ({ id: u.id, left_pct: remaining[u.id] ?? 0 }));
      await api.addMeal(title.trim() || recipe.title, uses);
      await onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się zapisać dania.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Oznacz jako ugotowane"
      subtitle="Wpisz, ile zostało z użytych produktów. Domownicy wracający później dostaną powiadomienie."
    >
      <form className="stack-form" onSubmit={handleConfirm}>
        <div className="form-group">
          <label htmlFor="meal-title">Nazwa dania</label>
          <input
            id="meal-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        {recipe.uses.length > 0 && (
          <div className="cooked-uses">
            {recipe.uses.map((u) => {
              const prod = productsById.get(u.id);
              if (!prod) return null;
              const val = remaining[u.id] ?? 0;
              return (
                <div key={u.id} className="cooked-use-row">
                  <div className="label-row">
                    <span>
                      <strong>{prod.name}</strong> (było {prod.left_pct}%)
                    </span>
                    <strong>{val === 0 ? 'Zużyte (0%)' : `Zostało ${val}%`}</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={prod.left_pct}
                    step={5}
                    value={val}
                    onChange={(e) =>
                      setRemaining((prev) => ({ ...prev, [u.id]: Number(e.target.value) }))
                    }
                  />
                </div>
              );
            })}
          </div>
        )}

        <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
          {busy ? 'Zapisywanie…' : 'Potwierdź ugotowanie'}
        </button>
      </form>
    </Sheet>
  );
};
