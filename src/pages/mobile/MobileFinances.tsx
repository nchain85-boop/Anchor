import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Droplets, Flame, Gauge, House, Landmark, Lock, Plus, Receipt, Wifi, Zap } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useProperty } from '../../contexts/PropertyContext';
import { db } from '../../lib/firebase';
import {
  addMeterReading,
  deleteExpense,
  deleteUtility,
  fireAndReport,
  markBillPaid,
  newDocId,
  recordSettlement,
  saveExpense,
  saveUtility,
} from '../../lib/householdActions';
import { DEFAULT_METER_UNITS, formatMoney, meterHistory, settleUpPlan, sortUtilities, validateReading } from '../../lib/financeEngine';
import { calculateEqualSplit, toMinor, fromMinor, validateShares } from '../../lib/splitEngine';
import { calendarDayDiff, formatDueLabel, formatRelative, fromDateTimeInputs, toDateTimeInputs } from '../../lib/format';
import { defaultSplitType } from '../../lib/permissions';
import { addCalendarDays } from '../../lib/time';
import type { ExpenseDoc, MemberDoc, UtilityDoc } from '../../types/schema';
import { Avatar, ErrorText, inputClass, primaryButtonClass, secondaryButtonClass } from '../../components/shared/ui';
import { Sheet, useNow, useToast } from '../../components/shared/feedback';

type Tab = 'bills' | 'expenses' | 'settle';
const BILL_ICONS: Record<UtilityDoc['category'], typeof Zap> = {
  electricity: Zap, gas: Flame, water: Droplets, internet: Wifi, council_tax: Landmark, rent_mortgage: House, other: Receipt,
};
const BILL_CATEGORIES: Record<UtilityDoc['category'], string> = {
  electricity: 'Electricity', gas: 'Gas', water: 'Water', internet: 'Internet', council_tax: 'Council tax', rent_mortgage: 'Rent / mortgage', other: 'Other',
};
const EXPENSE_CATEGORIES: Record<ExpenseDoc['category'], string> = {
  groceries: 'Groceries', utility: 'Bills', household_supplies: 'Household', maintenance: 'Repairs', shared_meal: 'Meal out', other: 'Other',
};
const SPLIT_LABEL: Record<ExpenseDoc['splitType'], string> = { equal: 'Split equally', custom: 'Custom split', household_pot: 'Household pot' };
const name = (m: MemberDoc | undefined) => (m ? m.nickname || m.displayName : 'Former member');

// ---------------------------------------------------------------- bill sheet
function BillSheet({ utility, onClose }: { utility: UtilityDoc | 'new'; onClose(): void }) {
  const { property, members, me, capabilities, activePropertyId } = useProperty();
  const { user } = useAuth();
  const { showError, showToast } = useToast();
  const tz = property!.timezone;
  const pid = activePropertyId!;
  const existing = utility === 'new' ? null : utility;
  const due = toDateTimeInputs(existing?.nextDueDate ?? addCalendarDays(Date.now(), 14, tz), tz);
  const canEdit = capabilities!.addExpenses;

  const [nameText, setNameText] = useState(existing?.name ?? '');
  const [category, setCategory] = useState<UtilityDoc['category']>(existing?.category ?? 'electricity');
  const [cycle, setCycle] = useState<UtilityDoc['billingCycle']>(existing?.billingCycle ?? 'monthly');
  const [date, setDate] = useState(due.date);
  const [amount, setAmount] = useState(existing ? String(existing.estimatedAmount) : '');
  const [autoPay, setAutoPay] = useState(existing?.autoPay ?? false);
  const [split, setSplit] = useState(property!.mode === 'housemates');
  const [reading, setReading] = useState('');
  const [unit, setUnit] = useState(existing?.meterReadings.at(-1)?.unit ?? DEFAULT_METER_UNITS[existing?.category ?? 'electricity'] ?? 'units');
  const [readingError, setReadingError] = useState('');

  function onSave(e: FormEvent) {
    e.preventDefault();
    const nextDueDate = fromDateTimeInputs(date, '09:00', tz);
    if (nextDueDate === null) return;
    const doc: UtilityDoc = {
      ...(existing ?? { meterReadings: [] }),
      id: existing?.id ?? newDocId(db),
      name: nameText.trim(),
      category,
      billingCycle: cycle,
      nextDueDate,
      estimatedAmount: Math.max(0, Number(amount) || 0),
      autoPay,
    };
    fireAndReport(saveUtility(db, pid, doc), showError, 'Couldn’t save the bill.');
    onClose();
  }

  function onPaid() {
    if (!existing || !me) return;
    // Guests are visitors: they don't share household bills.
    const sharers = members.filter((m) => m.role !== 'guest').map((m) => m.uid);
    fireAndReport(markBillPaid(db, pid, existing, me.uid, tz, split ? sharers : null), showError, 'Couldn’t mark it paid.');
    showToast({ message: split ? `Paid — split between ${sharers.length}` : 'Marked as paid' });
    onClose();
  }

  function onReading(e: FormEvent) {
    e.preventDefault();
    if (!existing || !user) return;
    const value = Number(reading);
    const problem = reading.trim() === '' ? 'Enter the number shown on the meter.' : validateReading(existing.meterReadings, value);
    if (problem) return setReadingError(problem);
    fireAndReport(
      addMeterReading(db, pid, existing, { id: newDocId(db), readingValue: value, unit: unit.trim() || 'units', recordedAt: Date.now(), recordedByUid: user.uid }),
      showError,
      'Couldn’t save the reading.',
    );
    setReading('');
    setReadingError('');
    showToast({ message: 'Reading saved' });
  }

  const history = existing ? meterHistory(existing.meterReadings) : [];
  const metered = existing && (existing.meterReadings.length > 0 || ['electricity', 'gas', 'water'].includes(existing.category));

  return (
    <div className="space-y-6">
      {existing && canEdit && (
        <div className="space-y-2 rounded-2xl bg-slate-950 p-4 ring-1 ring-slate-800">
          <button type="button" className={primaryButtonClass} onClick={onPaid}>Mark this bill paid</button>
          <label className="flex items-center gap-3 text-sm text-slate-300">
            <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={split} onChange={(e) => setSplit(e.target.checked)} />
            Also split {formatMoney(existing.estimatedAmount, property!.currency)} equally (guests excluded)
          </label>
          <p className="text-xs text-slate-500">Moves the due date on by one {existing.billingCycle.replace('ly', '')}.</p>
        </div>
      )}

      {metered && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-medium uppercase tracking-wide text-slate-400"><Gauge className="h-4 w-4" aria-hidden /> Meter readings</h3>
          {canEdit && (
            <form className="flex gap-2" onSubmit={onReading}>
              <input className={`${inputClass} min-w-0 flex-1`} inputMode="decimal" value={reading} onChange={(e) => setReading(e.target.value)} placeholder="Reading" aria-label="Meter reading" />
              <input className={`${inputClass} !w-20`} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Unit" maxLength={8} />
              <button type="submit" className="shrink-0 rounded-xl bg-amber-400 px-4 font-semibold text-slate-950">Log</button>
            </form>
          )}
          <ErrorText>{readingError}</ErrorText>
          {history.length === 0 ? (
            <p className="text-sm text-slate-500">No readings yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800 rounded-xl bg-slate-950 ring-1 ring-slate-800" data-testid="meter-history">
              {history.slice(0, 12).map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-3 px-3 py-2.5 text-sm">
                  <span>
                    <span className="font-medium tabular-nums">{r.readingValue} {r.unit}</span>
                    <span className="block text-xs text-slate-500">{formatRelative(r.recordedAt, Date.now())} · {name(members.find((m) => m.uid === r.recordedByUid))}</span>
                  </span>
                  {r.delta !== null && (
                    <span className="text-right text-xs text-slate-400">
                      +{r.delta} {r.unit}
                      {r.perDay !== null && <span className="block">{r.perDay} {r.unit}/day</span>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canEdit && (
        <form className="space-y-3" onSubmit={onSave}>
          {existing && <h3 className="text-sm font-medium uppercase tracking-wide text-slate-400">Details</h3>}
          <input className={inputClass} value={nameText} onChange={(e) => setNameText(e.target.value)} required maxLength={80} placeholder="e.g. Octopus Energy" aria-label="Bill name" />
          <div className="grid grid-cols-2 gap-3">
            <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as UtilityDoc['category'])} aria-label="Type">
              {(Object.keys(BILL_CATEGORIES) as UtilityDoc['category'][]).map((c) => <option key={c} value={c}>{BILL_CATEGORIES[c]}</option>)}
            </select>
            <select className={inputClass} value={cycle} onChange={(e) => setCycle(e.target.value as UtilityDoc['billingCycle'])} aria-label="Billing cycle">
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annual">Yearly</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-sm text-slate-300">Next due</span>
              <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label className="space-y-1">
              <span className="text-sm text-slate-300">About ({property!.currency})</span>
              <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Estimated amount" />
            </label>
          </div>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-amber-400" checked={autoPay} onChange={(e) => setAutoPay(e.target.checked)} />
            Paid by direct debit
          </label>
          <button type="submit" className={existing ? secondaryButtonClass : primaryButtonClass}>{existing ? 'Save changes' : 'Add bill'}</button>
          {existing && (
            <button
              type="button"
              className={`${secondaryButtonClass} text-red-300`}
              onClick={() => {
                if (!confirm(`Delete ${existing.name} and its readings?`)) return;
                fireAndReport(deleteUtility(db, pid, existing), showError, 'Couldn’t delete the bill.');
                onClose();
              }}
            >
              Delete bill
            </button>
          )}
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- expense sheet
function ExpenseSheet({ expense, onClose }: { expense: ExpenseDoc | 'new'; onClose(): void }) {
  const { property, members, me, activePropertyId } = useProperty();
  const { showError } = useToast();
  const pid = activePropertyId!;
  const existing = expense === 'new' ? null : expense;
  const [title, setTitle] = useState(existing?.title ?? '');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [category, setCategory] = useState<ExpenseDoc['category']>(existing?.category ?? 'groceries');
  const [paidBy, setPaidBy] = useState(existing?.paidByUid ?? me!.uid);
  const [splitType, setSplitType] = useState<ExpenseDoc['splitType']>(existing?.splitType ?? defaultSplitType(property!.mode));
  const [participants, setParticipants] = useState<string[]>(existing && existing.splitType === 'equal' ? Object.keys(existing.shares) : members.filter((m) => m.role !== 'guest').map((m) => m.uid));
  const [custom, setCustom] = useState<Record<string, string>>(() =>
    Object.fromEntries(members.map((m) => [m.uid, existing?.splitType === 'custom' ? String(existing.shares[m.uid] ?? '') : ''])),
  );
  const [error, setError] = useState('');

  const total = Number(amount);
  const customShares = Object.fromEntries(Object.entries(custom).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v)]));
  const customLeft = Number.isFinite(total) ? fromMinor(toMinor(total) - Object.values(customShares).reduce((a, v) => a + (Number.isFinite(v) ? toMinor(v) : 0), 0)) : 0;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(total) || total <= 0) return setError('Enter an amount.');
    let shares: Record<string, number> = {};
    if (splitType === 'equal') {
      if (participants.length === 0) return setError('Choose who’s sharing it.');
      shares = calculateEqualSplit(total, participants, paidBy);
    } else if (splitType === 'custom') {
      if (!validateShares(total, customShares)) return setError(`Shares must add up to ${formatMoney(total, property!.currency)}.`);
      shares = customShares;
    }
    const doc: ExpenseDoc = {
      ...(existing ?? {}),
      id: existing?.id ?? newDocId(db),
      title: title.trim(),
      amount: fromMinor(toMinor(total)),
      category,
      paidByUid: paidBy,
      splitType,
      shares,
      date: existing?.date ?? Date.now(),
      settled: existing?.settled ?? false,
    };
    fireAndReport(saveExpense(db, pid, doc), showError, 'Couldn’t save the expense.');
    onClose();
  }

  const seg = (on: boolean) => `rounded-lg py-2 text-sm font-medium ${on ? 'bg-slate-700 text-white' : 'text-slate-400'}`;

  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} placeholder="What was it?" aria-label="Expense title" />
      <div className="grid grid-cols-2 gap-3">
        <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`Amount (${property!.currency})`} aria-label="Amount" required />
        <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as ExpenseDoc['category'])} aria-label="Category">
          {(Object.keys(EXPENSE_CATEGORIES) as ExpenseDoc['category'][]).map((c) => <option key={c} value={c}>{EXPENSE_CATEGORIES[c]}</option>)}
        </select>
      </div>
      <label className="flex items-center gap-3 text-sm">
        <span className="text-slate-300">Paid by</span>
        <select className={`${inputClass} py-2`} value={paidBy} onChange={(e) => setPaidBy(e.target.value)} aria-label="Paid by">
          {members.map((m) => <option key={m.uid} value={m.uid}>{name(m)}{m.uid === me?.uid ? ' (you)' : ''}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-3 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
        {(['equal', 'custom', 'household_pot'] as const).map((t) => (
          <button key={t} type="button" className={seg(splitType === t)} onClick={() => setSplitType(t)} aria-pressed={splitType === t}>
            {t === 'equal' ? 'Equal' : t === 'custom' ? 'Custom' : 'Pot'}
          </button>
        ))}
      </div>
      {splitType === 'equal' && (
        <div className="flex flex-wrap gap-2">
          {members.map((m) => {
            const on = participants.includes(m.uid);
            return (
              <button
                key={m.uid}
                type="button"
                aria-pressed={on}
                onClick={() => setParticipants((p) => (on ? p.filter((u) => u !== m.uid) : [...p, m.uid]))}
                className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm ring-1 ${on ? 'bg-amber-400/10 ring-amber-400' : 'bg-slate-800 ring-slate-700'}`}
              >
                <Avatar member={m} size={28} />
                {name(m)}
                {on && Number.isFinite(total) && total > 0 && (
                  <span className="text-xs text-amber-200">{formatMoney(calculateEqualSplit(total, participants, paidBy)[m.uid] ?? 0, property!.currency)}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {splitType === 'custom' && (
        <div className="space-y-2">
          {members.map((m) => (
            <label key={m.uid} className="flex items-center gap-3">
              <Avatar member={m} size={28} />
              <span className="flex-1 text-sm">{name(m)}</span>
              <input
                className={`${inputClass} !w-28 py-2`}
                inputMode="decimal"
                value={custom[m.uid] ?? ''}
                onChange={(e) => setCustom((c) => ({ ...c, [m.uid]: e.target.value }))}
                placeholder="0.00"
                aria-label={`${name(m)}'s share`}
              />
            </label>
          ))}
          <p className={`text-right text-sm ${customLeft === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
            {customLeft === 0 ? 'Adds up ✓' : `${formatMoney(Math.abs(customLeft), property!.currency)} ${customLeft > 0 ? 'left to assign' : 'too much'}`}
          </p>
        </div>
      )}
      {splitType === 'household_pot' && <p className="text-sm text-slate-400">Paid from shared money — nobody owes anyone for this.</p>}
      <ErrorText>{error}</ErrorText>
      <button type="submit" className={primaryButtonClass}>{existing ? 'Save changes' : 'Add expense'}</button>
      {existing && (
        <button
          type="button"
          className={`${secondaryButtonClass} text-red-300`}
          onClick={() => {
            fireAndReport(deleteExpense(db, pid, existing), showError, 'Couldn’t delete the expense.');
            onClose();
          }}
        >
          Delete expense
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- page
export default function MobileFinances() {
  const { property, members, me, capabilities, utilities, expenses, activePropertyId } = useProperty();
  const { showError, showToast } = useToast();
  const now = useNow();
  const [tab, setTab] = useState<Tab>('bills');
  const [bill, setBill] = useState<UtilityDoc | 'new' | null>(null);
  const [expense, setExpense] = useState<ExpenseDoc | 'new' | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const memberUids = useMemo(() => members.map((m) => m.uid), [members]);
  const plan = useMemo(() => settleUpPlan(expenses, memberUids), [expenses, memberUids]);

  if (!property || !me || !capabilities || !activePropertyId) return null;
  if (!capabilities.viewExpenses) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-slate-900 p-8 text-center ring-1 ring-slate-800">
        <Lock className="h-10 w-10 text-slate-500" aria-hidden />
        <h2 className="text-lg font-semibold">House &amp; Bills</h2>
        <p className="text-sm text-slate-400">Bills and shared expenses are managed by the household admins.</p>
      </div>
    );
  }

  const money = (n: number) => formatMoney(n, property.currency);
  const memberOf = (uid: string) => members.find((m) => m.uid === uid);
  const canEdit = capabilities.addExpenses;
  const open = expenses.filter((e) => !e.settled);
  const settled = expenses.filter((e) => e.settled);
  const myBalance = plan.balances[me.uid] ?? 0;

  const expenseRow = (e: ExpenseDoc) => (
    <li key={e.id}>
      <button type="button" disabled={!canEdit} onClick={() => setExpense(e)} className="flex w-full items-center gap-3 rounded-2xl bg-slate-900 p-3 text-left ring-1 ring-slate-800" data-testid="expense-row">
        <Avatar member={memberOf(e.paidByUid) ?? { displayName: '?', avatarColor: '#475569' }} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{e.title}</span>
          <span className="block truncate text-xs text-slate-400">{name(memberOf(e.paidByUid))} paid · {SPLIT_LABEL[e.splitType]} · {formatRelative(e.date, now)}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums">{money(e.amount)}</span>
      </button>
    </li>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 rounded-xl bg-slate-900 p-1 ring-1 ring-slate-800" role="tablist">
        {(['bills', 'expenses', 'settle'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-lg py-2.5 text-sm font-medium ${tab === t ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>
            {t === 'bills' ? 'Bills' : t === 'expenses' ? 'Expenses' : 'Settle up'}
          </button>
        ))}
      </div>

      {tab === 'bills' && (
        <>
          {utilities.length === 0 && <p className="rounded-2xl bg-slate-900/50 p-6 text-center text-slate-400 ring-1 ring-slate-800">No bills yet. Add your energy, water, broadband and rent to see what’s due.</p>}
          <ul className="space-y-2">
            {sortUtilities(utilities).map((u) => {
              const Icon = BILL_ICONS[u.category];
              const days = calendarDayDiff(u.nextDueDate, now, property.timezone);
              const last = u.meterReadings.length ? [...u.meterReadings].sort((a, b) => b.recordedAt - a.recordedAt)[0] : undefined;
              return (
                <li key={u.id}>
                  <button type="button" onClick={() => setBill(u)} className={`flex w-full items-center gap-3 rounded-2xl bg-slate-900 p-3 text-left ring-1 ${days <= 3 ? 'ring-amber-500/50' : 'ring-slate-800'}`} data-testid="bill-row">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800"><Icon className="h-5 w-5 text-amber-300" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{u.name}</span>
                      <span className={`block truncate text-xs ${days < 0 ? 'text-red-300' : 'text-slate-400'}`}>
                        {days < 0 ? 'Overdue' : `Due ${formatDueLabel(u.nextDueDate, now, property.timezone).replace(/ \d\d:\d\d$/, '')}`}
                        {u.autoPay && ' · direct debit'}
                        {last && ` · last reading ${last.readingValue} ${last.unit}`}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{money(u.estimatedAmount)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {canEdit && (
            <button type="button" className={secondaryButtonClass} onClick={() => setBill('new')}>
              <Plus className="h-5 w-5" aria-hidden /> Add a bill
            </button>
          )}
        </>
      )}

      {tab === 'expenses' && (
        <>
          {canEdit && (
            <button type="button" className={primaryButtonClass} onClick={() => setExpense('new')}>
              <Plus className="h-5 w-5" aria-hidden /> Add an expense
            </button>
          )}
          {open.length === 0 && <p className="rounded-2xl bg-slate-900/50 p-6 text-center text-slate-400 ring-1 ring-slate-800">No open expenses.</p>}
          <ul className="space-y-2">{open.map(expenseRow)}</ul>
          {settled.length > 0 && (
            <>
              <button type="button" onClick={() => setShowHistory(!showHistory)} className="text-sm font-medium uppercase tracking-wide text-slate-400" aria-expanded={showHistory}>
                Settled history · {settled.length}
              </button>
              {showHistory && <ul className="space-y-2 opacity-70">{settled.slice(0, 50).map(expenseRow)}</ul>}
            </>
          )}
        </>
      )}

      {tab === 'settle' && (
        <>
          <section className="rounded-2xl bg-slate-900 p-4 ring-1 ring-slate-800">
            <p className="text-sm text-slate-400">Your balance</p>
            <p className={`text-3xl font-semibold tabular-nums ${myBalance > 0 ? 'text-emerald-300' : myBalance < 0 ? 'text-red-300' : ''}`} data-testid="my-balance">
              {myBalance === 0 ? 'All square' : myBalance > 0 ? `You’re owed ${money(myBalance)}` : `You owe ${money(-myBalance)}`}
            </p>
          </section>
          <ul className="space-y-2">
            {members.map((m) => {
              const b = plan.balances[m.uid] ?? 0;
              return (
                <li key={m.uid} className="flex items-center gap-3 rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
                  <Avatar member={m} size={32} />
                  <span className="flex-1 font-medium">{name(m)}</span>
                  <span className={`tabular-nums ${b > 0 ? 'text-emerald-300' : b < 0 ? 'text-red-300' : 'text-slate-500'}`}>{b === 0 ? 'square' : b > 0 ? `+${money(b)}` : `−${money(-b)}`}</span>
                </li>
              );
            })}
          </ul>
          <section className="space-y-2">
            <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Fewest payments to settle</h2>
            {plan.allSquare ? (
              <p className="rounded-2xl bg-emerald-500/10 p-4 text-center text-emerald-200 ring-1 ring-emerald-500/30">Everyone’s square 🎉</p>
            ) : (
              <ul className="space-y-2" data-testid="transfers">
                {plan.transfers.map((t) => {
                  const from = memberOf(t.fromUid);
                  const to = memberOf(t.toUid);
                  return (
                    <li key={`${t.fromUid}-${t.toUid}`} className="flex items-center gap-2 rounded-2xl bg-slate-900 p-3 ring-1 ring-slate-800">
                      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                        <span className="truncate font-medium">{name(from)}</span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
                        <span className="truncate font-medium">{name(to)}</span>
                        <span className="ml-auto shrink-0 font-semibold tabular-nums">{money(t.amount)}</span>
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className="shrink-0 rounded-xl bg-amber-400 px-3 py-2 text-sm font-semibold text-slate-950"
                          onClick={() => {
                            fireAndReport(recordSettlement(db, activePropertyId, expenses, memberUids, t, { from: name(from), to: name(to) }), showError, 'Couldn’t record the payment.');
                            showToast({ message: `Recorded ${name(from)} → ${name(to)} ${money(t.amount)}` });
                          }}
                        >
                          Mark paid
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-slate-500">Pay each other however you like (bank transfer, cash), then tap “Mark paid”. Household-pot expenses don’t count towards balances.</p>
          </section>
        </>
      )}

      <Sheet title={bill === 'new' ? 'New bill' : bill ? bill.name : ''} open={bill !== null} onClose={() => setBill(null)}>
        {bill && <BillSheet utility={bill === 'new' ? 'new' : (utilities.find((u) => u.id === bill.id) ?? bill)} onClose={() => setBill(null)} />}
      </Sheet>
      <Sheet title={expense === 'new' ? 'New expense' : 'Edit expense'} open={expense !== null} onClose={() => setExpense(null)}>
        {expense && <ExpenseSheet expense={expense} onClose={() => setExpense(null)} />}
      </Sheet>
    </div>
  );
}
