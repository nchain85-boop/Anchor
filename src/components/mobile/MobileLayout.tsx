import { NavLink, Outlet, Link } from 'react-router-dom';
import { Anchor, House, ListChecks, Receipt, Settings, ShoppingCart } from 'lucide-react';
import { useProperty } from '../../contexts/PropertyContext';
import { categorizeChores } from '../../lib/choreEngine';
import { FullScreenSpinner, PresenceBadge } from '../shared/ui';
import { OfflineBanner, useNow } from '../shared/feedback';

const TABS = [
  { to: '/m/home', label: 'Home', Icon: House },
  { to: '/m/shopping', label: 'Shopping', Icon: ShoppingCart },
  { to: '/m/chores', label: 'Chores', Icon: ListChecks },
  { to: '/m/finances', label: 'House & Bills', Icon: Receipt },
] as const;

export default function MobileLayout() {
  const { property, me, loading, error, pending, shoppingItems, chores } = useProperty();
  const now = useNow();

  if (loading) return <FullScreenSpinner />;
  if (error || !property || !me) {
    return <FullScreenSpinner label={error ? 'Couldn’t load your household. Check your connection.' : 'Loading household…'} />;
  }

  const toBuy = shoppingItems.filter((i) => !i.isPurchased).length;
  const mine = categorizeChores(chores.filter((c) => c.currentAssigneeUid === me.uid), now, property.timezone);
  const myOpenChores = mine.overdue.length + mine.dueToday.length;
  const pendingCount = pending.chores.size + pending.shoppingItems.size + pending.notes.size;

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-md items-center gap-3 px-4">
          <Anchor className="h-5 w-5 shrink-0 text-amber-400" aria-hidden />
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold" data-testid="property-name">
            {property.name}
          </h1>
          <Link to="/m/home" aria-label="My status">
            <PresenceBadge member={me} nowMs={now} />
          </Link>
          <Link to="/m/settings" className="-mr-2 rounded-lg p-2 text-slate-400 hover:text-slate-100" aria-label="Settings">
            <Settings className="h-5 w-5" />
          </Link>
        </div>
        <OfflineBanner pendingCount={pendingCount} />
      </header>

      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4">
        <Outlet />
      </main>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        aria-label="Main"
      >
        <ul className="mx-auto grid h-16 max-w-md grid-cols-4">
          {TABS.map(({ to, label, Icon }) => {
            const badge = to === '/m/shopping' ? toBuy : to === '/m/chores' ? myOpenChores : 0;
            return (
              <li key={to}>
                <NavLink
                  to={to}
                  className={({ isActive }) =>
                    `flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${isActive ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'}`
                  }
                >
                  <span className="relative">
                    <Icon className="h-6 w-6" aria-hidden />
                    {badge > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 min-w-[1.1rem] rounded-full bg-amber-400 px-1 text-center text-[10px] font-bold leading-[1.1rem] text-slate-950">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </span>
                  {label}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
