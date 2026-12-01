import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Anchor } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { PropertyProvider, useProperty } from './contexts/PropertyContext';
import { FullScreenSpinner } from './components/shared/ui';
import OnboardingPage from './pages/OnboardingPage';
import MobileLayout from './components/mobile/MobileLayout';
import MobileHome from './pages/mobile/MobileHome';
import MobileShopping from './pages/mobile/MobileShopping';
import MobileChores from './pages/mobile/MobileChores';
import MobileFinances from './pages/mobile/MobileFinances';
import MobileSettings from './pages/mobile/MobileSettings';
import { ToastProvider } from './components/shared/feedback';

/** Set on a wall tablet during kiosk setup so `/` always lands on the kiosk. */
export const DEVICE_MODE_KEY = 'anchor.deviceMode';

function isKioskDevice(): boolean {
  try {
    return localStorage.getItem(DEVICE_MODE_KEY) === 'kiosk';
  } catch {
    return false;
  }
}

/** `/` — send each device to the right place for its mode and auth state. */
function RootRedirect() {
  const { user, kiosk, loading } = useAuth();
  const { memberships, membershipsLoading } = useProperty();
  if (loading) return <FullScreenSpinner />;
  if (kiosk) return <Navigate to="/kiosk" replace />;
  if (isKioskDevice()) return <Navigate to="/kiosk/setup" replace />;
  if (!user) return <Navigate to="/onboarding" replace />;
  if (membershipsLoading) return <FullScreenSpinner label="Finding your household…" />;
  return <Navigate to={memberships.length > 0 ? '/m/home' : '/onboarding'} replace />;
}

/** Mobile routes need a signed-in person who belongs to a household. */
function RequireMember({ children }: { children: ReactNode }) {
  const { user, kiosk, loading } = useAuth();
  const { memberships, membershipsLoading } = useProperty();
  if (loading || (user && membershipsLoading)) return <FullScreenSpinner />;
  if (kiosk) return <Navigate to="/kiosk" replace />;
  if (!user || memberships.length === 0) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

function Placeholder({ title }: { title: string }) {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <Anchor className="h-12 w-12 text-amber-400" aria-hidden />
      <h1 className="text-3xl font-semibold">Anchor</h1>
      <p className="text-slate-400">{title} — coming in a later milestone.</p>
    </main>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PropertyProvider>
        <ToastProvider>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/kiosk/setup" element={<Placeholder title="Wall tablet pairing" />} />
          <Route path="/kiosk" element={<Placeholder title="Wall tablet" />} />
          <Route path="/m" element={<RequireMember><MobileLayout /></RequireMember>}>
            <Route index element={<Navigate to="/m/home" replace />} />
            <Route path="home" element={<MobileHome />} />
            <Route path="shopping" element={<MobileShopping />} />
            <Route path="chores" element={<MobileChores />} />
            <Route path="finances" element={<MobileFinances />} />
            <Route path="settings" element={<MobileSettings />} />
            <Route path="*" element={<Navigate to="/m/home" replace />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </ToastProvider>
      </PropertyProvider>
    </AuthProvider>
  );
}
