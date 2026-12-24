import { useQuery } from '@tanstack/react-query';
import { Search, UserRound } from 'lucide-react';
import { NavLink, Route, Routes } from 'react-router';
import { api, type Status } from './api.ts';
import { AccountPage } from './pages/AccountPage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { LoginPage, SetupPage } from './pages/SignInPages.tsx';

const NAV = [{ to: '/', label: 'Search', Icon: Search }, { to: '/account', label: 'Account', Icon: UserRound }];

export function Logo() {
  return <span className="flex items-center gap-3 text-xl font-bold"><img src="/icon.svg" alt="" className="size-9" />Encorr</span>;
}

export function App() {
  const status = useQuery({ queryKey: ['status'], queryFn: () => api<Status>('/status') });
  if (status.isPending) return <p className="grid min-h-dvh place-items-center text-gray-400">Loading…</p>;
  if (status.isError) {
    return (
      <div className="grid min-h-dvh place-content-center gap-4 p-6 text-center">
        <p role="alert">{status.error.message}</p>
        <button type="button" className="button" onClick={() => status.refetch()}>Try again</button>
      </div>
    );
  }
  const { setupNeeded, user } = status.data;
  if (setupNeeded) return <SetupPage />;
  if (!user) return <LoginPage />;

  return (
    <div className="md:pl-60">
      <nav aria-label="Main" className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-gray-700 bg-gray-800/60 p-4 md:flex">
        <div className="mb-8 px-2 pt-2"><Logo /></div>
        {NAV.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `mb-1 flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium transition-colors ${isActive ? 'bg-indigo-600 text-white' : 'text-gray-300 hover:bg-gray-700'}`}>
            <Icon size={20} aria-hidden />{label}
          </NavLink>
        ))}
        <p className="mt-auto truncate px-3 text-sm text-gray-400">{user.name}</p>
      </nav>
      <main className="mx-auto max-w-7xl px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pb-12">
        <Routes>
          <Route path="/" element={<SearchPage />} />
          <Route path="/account" element={<AccountPage user={user} />} />
          <Route path="*" element={<p className="pt-16 text-center text-gray-300">That page does not exist.</p>} />
        </Routes>
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-gray-700 bg-gray-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {NAV.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium ${isActive ? 'text-indigo-300' : 'text-gray-400'}`}>
            <Icon size={22} aria-hidden />{label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
