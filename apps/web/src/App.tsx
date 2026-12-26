import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Compass, ListMusic, Settings, UserRound, UsersRound } from 'lucide-react';
import { Link, NavLink, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { api, can, type MyRequests, type Status, type User } from './api.ts';
import { AlbumPage, ArtistPage } from './pages/MusicPages.tsx';
import { RequestsPage } from './pages/RequestsPage.tsx';
import { JoinPage } from './pages/JoinPage.tsx';
import { PeoplePage } from './pages/PeoplePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { ImportPage } from './pages/ImportPage.tsx';
import { GenrePage } from './pages/Discover.tsx';
import { SignedInPage } from './pages/SignedInPage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { LoginPage, SetupPage } from './pages/SignInPages.tsx';

const NAV: { to: string; label: string; Icon: typeof Compass; show?: (u: User) => boolean }[] = [
  { to: '/', label: 'Discover', Icon: Compass }, { to: '/requests', label: 'Requests', Icon: ListMusic },
  { to: '/people', label: 'People', Icon: UsersRound, show: (u) => can(u, 'people.manage') || can(u, 'people.invite') }, { to: '/settings', label: 'Settings', Icon: Settings, show: (u) => can(u, 'settings.manage') || can(u, 'activity.view') }, { to: '/account', label: 'Account', Icon: UserRound },
];

export function Logo() {
  return <img src="/logo/encorr-logo-on-dark.svg" alt="Encorr" width={2000} height={604} className="h-12 w-auto" />;
}

function Count({ count, what, className }: { count: number; what: string; className: string }) {
  if (!count) return null;
  return <span className={`grid h-5 min-w-5 place-items-center rounded-full bg-gray-100 px-1.5 text-xs font-semibold text-ink ${className}`}>{count > 99 ? '99+' : count}<span className="sr-only"> {what}</span></span>;
}

export function App() {
  const { pathname } = useLocation();
  const how = useNavigationType();
  // A new page starts at the top. Going back keeps the browser's own position.
  useEffect(() => {
    if (how !== 'PUSH') return;
    scrollTo(0, 0);
    // Keyboard and screen reader users continue in the new page, not where the old link was.
    const main = document.getElementById('main');
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }, [pathname, how]);
  const status = useQuery({ queryKey: ['status'], queryFn: () => api<Status>('/status'), refetchInterval: 5 * 60_000 });
  const user = status.data?.user;
  const mine = useQuery({ queryKey: ['my-requests'], queryFn: () => api<MyRequests>('/me/requests'), enabled: !!user && can(user, 'requests.manage'), refetchInterval: 30_000 });
  const news = useQuery({ queryKey: ['news', 'count'], queryFn: () => api<{ unseen: number }>('/me/news/count'), enabled: !!user, refetchInterval: 5 * 60_000 });
  if (status.isPending) return <p className="grid min-h-dvh place-items-center text-gray-400">Loading…</p>;
  if (status.isError) {
    return (
      <div className="grid min-h-dvh place-content-center gap-4 p-6 text-center">
        <p role="alert">{status.error.message}</p>
        <button type="button" className="button" onClick={() => status.refetch()}>Try again</button>
      </div>
    );
  }
  if (status.data.setupNeeded) return <SetupPage />;
  if (pathname === '/join') return <JoinPage user={user ?? null} plex={status.data.plex} oidc={status.data.oidc} />;
  if (pathname === '/signed-in') return <SignedInPage />;
  if (!user) return <LoginPage plex={status.data.plex} oidc={status.data.oidc} />;

  const nav = NAV.filter((n) => !n.show || n.show(user));
  const waiting = can(user, 'requests.manage') ? (mine.data?.waiting ?? 0) : 0;
  const counts: Record<string, { count: number; what: string }> = { '/requests': { count: waiting, what: 'waiting for approval' }, '/': { count: news.data?.unseen ?? 0, what: 'new from artists you follow' } };
  return (
    <div className="md:pl-60">
      <a href="#main" className="button fixed top-2 left-2 z-30 -translate-y-20 focus:translate-y-0">Skip to the page</a>
      <nav aria-label="Main" className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-gray-700 bg-gray-800/60 p-4 md:flex">
        <Link to="/" className="mb-8 self-start rounded-lg px-1 pt-2"><Logo /></Link>
        {nav.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `mb-1 flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium transition-colors ${isActive ? 'bg-brand text-ink' : 'text-gray-300 hover:bg-gray-700'}`}>
            <Icon size={20} aria-hidden />{label}{counts[to] && <Count {...counts[to]} className="ml-auto" />}
          </NavLink>
        ))}
        <p className="mt-auto truncate px-3 text-sm text-gray-400">{user.name}</p>
      </nav>
      <main id="main" tabIndex={-1} className="outline-none mx-auto max-w-7xl px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pb-12">
        <Routes>
          <Route path="/" element={<SearchPage userId={user.id} />} />
          <Route path="/album/:id" element={<AlbumPage user={user} />} />
          <Route path="/artist/:id" element={<ArtistPage user={user} />} />
          <Route path="/requests" element={<RequestsPage user={user} />} />
          {can(user, 'request.albums') && <Route path="/import" element={<ImportPage user={user} />} />}
          <Route path="/genre/:id" element={<GenrePage />} />
          {nav.some((n) => n.to === '/settings') && <Route path="/settings/:section?" element={<SettingsPage user={user} />} />}
          {nav.some((n) => n.to === '/people') && <Route path="/people/:section?" element={<PeoplePage me={user} />} />}
          <Route path="/account" element={<AccountPage user={user} />} />
          <Route path="*" element={<h1 className="pt-16 text-center text-gray-300">That page does not exist.</h1>} />
        </Routes>
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-gray-700 bg-gray-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {nav.map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium ${isActive ? 'text-brand-light' : 'text-gray-400'}`}>
            <Icon size={22} aria-hidden />{label}{counts[to] && <Count {...counts[to]} className="absolute top-1 left-1/2 ml-1.5" />}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
