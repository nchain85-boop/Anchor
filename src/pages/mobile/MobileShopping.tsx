import { useMemo, useState, type FormEvent } from 'react';
import { Check, ChevronDown, CloudOff, Plus, Star, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import {
  addShoppingItem,
  clearPurchased,
  deleteShoppingItem,
  fireAndReport,
  reAddItem,
  setPurchased,
  setStaple,
} from '../../lib/householdActions';
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  groupActiveItems,
  guessCategory,
  parseQuickAdd,
  purchasedItems,
  stapleSuggestions,
  type ShoppingCategory,
} from '../../lib/shoppingEngine';
import type { ShoppingItemDoc } from '../../types/schema';
import { useToast } from '../../components/shared/feedback';

function ItemRow({
  item,
  pending,
  canEdit,
  onToggle,
  onStar,
  onDelete,
}: {
  item: ShoppingItemDoc;
  pending: boolean;
  canEdit: boolean;
  onToggle(): void;
  onStar(): void;
  onDelete?(): void;
}) {
  return (
    <li className="flex items-center gap-1 rounded-xl bg-slate-900 ring-1 ring-slate-800" data-testid="shopping-item">
      <button
        type="button"
        onClick={onToggle}
        className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 px-3 text-left"
        aria-label={`${item.isPurchased ? 'Put back' : 'Tick off'} ${item.name}`}
      >
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-2 transition ${
            item.isPurchased ? 'bg-emerald-500 ring-emerald-500' : 'ring-slate-600'
          }`}
          aria-hidden
        >
          {item.isPurchased && <Check className="h-4 w-4 text-slate-950" strokeWidth={3} />}
        </span>
        <span className={`min-w-0 flex-1 truncate text-base ${item.isPurchased ? 'text-slate-500 line-through' : ''}`}>{item.name}</span>
        {item.quantity && <span className="shrink-0 text-sm text-slate-400">{item.quantity}</span>}
        {pending && <CloudOff className="h-4 w-4 shrink-0 text-amber-300" aria-label="Waiting to sync" />}
      </button>
      {canEdit && (
        <button
          type="button"
          onClick={onStar}
          className="p-3"
          aria-label={item.isStaple ? `Remove ${item.name} from staples` : `Make ${item.name} a staple`}
          aria-pressed={item.isStaple}
        >
          <Star className={`h-5 w-5 ${item.isStaple ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`} />
        </button>
      )}
      {canEdit && onDelete && (
        <button type="button" onClick={onDelete} className="p-3 pl-0 text-slate-600 hover:text-red-300" aria-label={`Delete ${item.name}`}>
          <Trash2 className="h-5 w-5" />
        </button>
      )}
    </li>
  );
}

export default function MobileShopping() {
  const { shoppingItems, pending, me, activePropertyId } = useProperty();
  const { user } = useAuth();
  const { showError, showToast } = useToast();
  const [text, setText] = useState('');
  const [categoryOverride, setCategoryOverride] = useState<ShoppingCategory | null>(null);
  const [showBasket, setShowBasket] = useState(false);

  const isGuest = me?.role === 'guest';
  const parsed = parseQuickAdd(text);
  const category = categoryOverride ?? guessCategory(parsed.name);
  const groups = useMemo(() => groupActiveItems(shoppingItems, parsed.name), [shoppingItems, parsed.name]);
  const staples = stapleSuggestions(shoppingItems);
  const basket = purchasedItems(shoppingItems);
  const totalActive = shoppingItems.filter((i) => !i.isPurchased).length;

  if (!activePropertyId || !user) return null;
  const pid = activePropertyId;
  const uid = user.uid;

  function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!parsed.name) return;
    fireAndReport(addShoppingItem(db, pid, uid, shoppingItems, { ...parsed, category }), showError, `Couldn’t add ${parsed.name}.`);
    setText('');
    setCategoryOverride(null);
  }

  const toggle = (item: ShoppingItemDoc) => fireAndReport(setPurchased(db, pid, uid, item, !item.isPurchased), showError);
  const star = (item: ShoppingItemDoc) => fireAndReport(setStaple(db, pid, item, !item.isStaple), showError);
  const remove = (item: ShoppingItemDoc) => {
    fireAndReport(deleteShoppingItem(db, pid, item), showError);
    showToast({ message: `Removed ${item.name}` });
  };
  // Guests may only tick items on/off (rules), so their re-add is "un-tick".
  const reAdd = (item: ShoppingItemDoc) =>
    fireAndReport(isGuest ? setPurchased(db, pid, uid, item, false) : reAddItem(db, pid, uid, item), showError);

  return (
    <div className="space-y-5">
      <form onSubmit={onAdd} className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 space-y-2 bg-slate-950/95 px-4 pb-3 pt-1 backdrop-blur">
        <div className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add or search… e.g. 2L milk"
            aria-label="Add or search items"
            className="min-w-0 flex-1 rounded-xl bg-slate-900 px-4 py-3 text-base ring-1 ring-slate-700 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
            enterKeyHint="done"
          />
          <button type="submit" disabled={!parsed.name} className="shrink-0 rounded-xl bg-amber-400 px-4 text-slate-950 disabled:opacity-40" aria-label="Add item">
            <Plus className="h-6 w-6" />
          </button>
        </div>
        {parsed.name && (
          <label className="flex items-center gap-2 text-sm text-slate-400">
            Aisle
            <select
              value={category}
              onChange={(e) => setCategoryOverride(e.target.value as ShoppingCategory)}
              className="rounded-lg bg-slate-900 px-2 py-1 text-slate-200 ring-1 ring-slate-700"
            >
              {CATEGORY_ORDER.map((c) => (
                <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
              ))}
            </select>
            {parsed.quantity && <span className="text-slate-500">· qty {parsed.quantity}</span>}
          </label>
        )}
      </form>

      {staples.length > 0 && (
        <section aria-labelledby="staples-heading">
          <h2 id="staples-heading" className="mb-2 text-sm font-medium uppercase tracking-wide text-slate-400">Quick re-add</h2>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {staples.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => reAdd(s)}
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-slate-800 px-4 py-2.5 text-sm font-medium ring-1 ring-slate-700 hover:bg-slate-700 active:scale-95"
              >
                <Plus className="h-4 w-4 text-amber-300" aria-hidden />
                {s.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {groups.length === 0 ? (
        <p className="rounded-2xl bg-slate-900/50 p-6 text-center text-slate-400 ring-1 ring-slate-800">
          {totalActive === 0 ? 'The list is empty. Nice!' : `Nothing matches “${parsed.name}”. Tap + to add it.`}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.category} aria-label={g.label}>
            <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-slate-400">
              {g.label} <span className="text-slate-600">· {g.items.length}</span>
            </h2>
            <ul className="space-y-2">
              {g.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  pending={pending.shoppingItems.has(item.id)}
                  canEdit={!isGuest}
                  onToggle={() => toggle(item)}
                  onStar={() => star(item)}
                  onDelete={() => remove(item)}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {basket.length > 0 && (
        <section>
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setShowBasket(!showBasket)} className="flex items-center gap-1 py-2 text-sm font-medium uppercase tracking-wide text-slate-400" aria-expanded={showBasket}>
              In the basket · {basket.length}
              <ChevronDown className={`h-4 w-4 transition ${showBasket ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {!isGuest && basket.some((i) => !i.isStaple) && (
              <button type="button" onClick={() => fireAndReport(clearPurchased(db, pid, shoppingItems), showError)} className="rounded-lg px-2 py-1 text-sm text-slate-400 hover:text-slate-200">
                Clear bought
              </button>
            )}
          </div>
          {showBasket && (
            <ul className="mt-2 space-y-2">
              {basket.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  pending={pending.shoppingItems.has(item.id)}
                  canEdit={!isGuest}
                  onToggle={() => toggle(item)}
                  onStar={() => star(item)}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
