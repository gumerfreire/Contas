import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { AppLayout } from './components/Layout';
import { ReauthModal } from './components/ReauthModal';
import { Spinner } from './components/ui';
import { useSession } from './db/hooks';
import AnalysisPage from './pages/AnalysisPage';
import CategoriesPage from './pages/CategoriesPage';
import DashboardPage from './pages/DashboardPage';
import ExpenseFormPage from './pages/ExpenseFormPage';
import OnboardingPage from './pages/OnboardingPage';
import SettingsPage from './pages/SettingsPage';
import WalletsPage from './pages/WalletsPage';

function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-50 text-teal-700">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-lg shadow-teal-900/20">
        <Wallet size={28} aria-hidden />
      </div>
      <Spinner size={22} />
    </div>
  );
}

function PlainLayout() {
  return (
    <main className="mx-auto w-full max-w-md px-4 pb-16 pt-5">
      <Outlet />
    </main>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

function AppRoutes() {
  const session = useSession();

  if (session === undefined) return <Splash />;

  if (!session.token) {
    return (
      <Routes>
        <Route path="/bienvenida" element={<OnboardingPage />} />
        <Route path="*" element={<Navigate to="/bienvenida" replace />} />
      </Routes>
    );
  }

  return (
    <>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/analisis" element={<AnalysisPage />} />
          <Route path="/ajustes" element={<SettingsPage />} />
        </Route>
        <Route element={<PlainLayout />}>
          <Route path="/ajustes/categorias" element={<CategoriesPage />} />
          <Route path="/ajustes/carteras" element={<WalletsPage />} />
        </Route>
        <Route path="/gasto/nuevo" element={<ExpenseFormPage />} />
        <Route path="/gasto/:id" element={<ExpenseFormPage />} />
        <Route path="/bienvenida" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ReauthModal />
    </>
  );
}
