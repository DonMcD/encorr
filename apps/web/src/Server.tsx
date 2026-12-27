import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Outlet, useLocation, useOutletContext } from 'react-router';
import { can, type User } from './api.ts';
import { Tabs } from './Tabs.tsx';

const invites = (u: User) => can(u, 'people.invite') || can(u, 'people.manage');
const manages = (u: User) => can(u, 'settings.manage');

/** Everything about running Encorr, for the people who may do some of it. */
const TABS: { to: string; label: string; show: (u: User) => boolean }[] = [
  { to: '/people', label: 'People', show: invites }, { to: '/people/groups', label: 'Groups', show: (u) => can(u, 'people.manage') },
  { to: '/settings/lidarr', label: 'Lidarr', show: manages }, { to: '/settings/notifications', label: 'Notifications', show: manages }, { to: '/settings/youtube', label: 'YouTube', show: manages },
  { to: '/settings/sign-in', label: 'Sign-in', show: (u) => u.admin }, { to: '/settings/activity', label: 'Activity', show: (u) => can(u, 'activity.view') },
];
export const serverTabs = (u: User) => TABS.filter((t) => t.show(u));

/** The top stays in place while the tab changes, and only what is below it is replaced. */
export function ServerPage({ user }: { user: User }) {
  const { pathname } = useLocation();
  const [corner, setCorner] = useState<HTMLElement | null>(null);
  const tabs = serverTabs(user).map((t) => ({ ...t, on: t.to === pathname }));
  return (
    <div className="max-w-3xl pt-[max(1.5rem,env(safe-area-inset-top))] md:pt-10">
      <header className="mb-5 flex min-h-11 flex-wrap items-center justify-between gap-3"><h1 className="text-4xl font-bold">Server</h1><div ref={setCorner} /></header>
      {tabs.length > 1 && <Tabs label="Server" tabs={tabs} />}
      <div key={pathname} className="animate-appear space-y-6"><Outlet context={corner} /></div>
    </div>
  );
}
/** Puts a tab's main button beside the title. */
export function InCorner({ children }: { children: ReactNode }) {
  const corner = useOutletContext<HTMLElement | null>();
  return corner && createPortal(children, corner);
}
