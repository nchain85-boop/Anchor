import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { PropertyProvider, useProperty } from './contexts/PropertyContext';
import { FullScreenSpinner } from './components/shared/ui';
import OnboardingPage from './pages/OnboardingPage';
import KioskSetupPage from './pages/KioskSetupPage';
import KioskDashboard from './pages/kiosk/KioskDashboard';
import MobileLayout from './components/mobile/MobileLayout';
import MobileHome from './pages/mobile/MobileHome';
import MobileShopping from './pages/mobile/MobileShopping';
import MobileChores from './pages/mobile/MobileChores';
import MobileFinances from './pages/mobile/MobileFinances';
import MobileSettings from './pages/mobile/MobileSettings';
import { ToastProvider } from './components/shared/feedback';
import { isKioskDevice } from './lib/kioskService';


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

/** The wall dashboard needs a paired kiosk session. */
function RequireKiosk({ children }: { children: ReactNode }) {
  const { kiosk, loading } = useAuth();
  if (loading) return <FullScreenSpinner />;
  if (!kiosk) return <Navigate to="/kiosk/setup" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <PropertyProvider>
        <ToastProvider>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/kiosk/setup" element={<KioskSetupPage />} />
          <Route path="/kiosk" element={<RequireKiosk><KioskDashboard /></RequireKiosk>} />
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
