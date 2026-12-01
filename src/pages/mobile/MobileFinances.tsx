// Placeholder until Milestone 5 (utilities, meter readings, expenses & split balances).
import { Lock, Receipt } from 'lucide-react';
import { useProperty } from '../../contexts/PropertyContext';

export default function MobileFinances() {
  const { capabilities } = useProperty();
  const allowed = capabilities?.viewExpenses ?? false;
  const Icon = allowed ? Receipt : Lock;
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl bg-slate-900 p-8 text-center ring-1 ring-slate-800">
      <Icon className="h-10 w-10 text-slate-500" aria-hidden />
      <h2 className="text-lg font-semibold">House &amp; Bills</h2>
      <p className="text-sm text-slate-400">
        {allowed
          ? 'Bills, meter readings and expense splitting arrive in the next update.'
          : 'Bills and shared expenses are managed by the household admins.'}
      </p>
    </div>
  );
}
