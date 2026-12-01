import { Navigate, Route, Routes } from 'react-router-dom';
import { Home } from 'lucide-react';

// Milestone 1 shell. Milestone 2 replaces `/` with the auth/device-mode guard
// that redirects to /onboarding, /kiosk or /m/home.
function Placeholder({ title }: { title: string }) {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <Home className="h-12 w-12 text-amber-400" aria-hidden />
      <h1 className="text-3xl font-semibold">HearthHub</h1>
      <p className="text-slate-400">{title} — coming in a later milestone.</p>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Placeholder title="Household hub" />} />
      <Route path="/onboarding" element={<Placeholder title="Onboarding" />} />
      <Route path="/kiosk/*" element={<Placeholder title="Wall tablet" />} />
      <Route path="/m/*" element={<Placeholder title="Mobile" />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
