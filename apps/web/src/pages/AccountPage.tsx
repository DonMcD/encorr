import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, LogOut, Settings, UsersRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, can, type Connections, type Device, type User } from '../api.ts';
import { Field, Problem, useTitle } from '../ui.tsx';
import { forgetSearches } from '../recent.ts';
import { useFollow, useFollowing } from '../FollowButton.tsx';
import { Art } from '../components.tsx';
import { useOutside } from './SignInPages.tsx';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A rough name such as "Safari on iPhone", good enough to recognise your own device. */
function deviceName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Unknown browser';
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return system ? `${browser} on ${system}` : browser;
}

function ConnectedAccounts({ data }: { data: Connections }) {
  const client = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const go = useOutside();
  const remove = useMutation({ mutationFn: (provider: string) => api(`/me/connections/${provider}`, { method: 'DELETE' }), onSuccess: () => client.invalidateQueries({ queryKey: ['connections'] }) });
  return (
    <section className="panel">
      <h2 className="text-lg font-semibold">Connected accounts</h2>
      <p className="mb-2 text-sm text-gray-400">Other ways to sign in to this account.</p>
      <Problem error={remove.error} />
      <ul className="divide-y divide-gray-700">
        {data.connections.map((c) => (
          <li key={c.provider} className="space-y-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0"><p className="font-medium">{c.name}</p><p className="text-sm text-gray-400 wrap-anywhere">{c.label ? `Connected as ${c.label}` : 'Not connected'}{!c.on && ' · turned off by an admin'}</p></div>
              {c.label ? <button type="button" className="button-quiet shrink-0" disabled={remove.isPending} onClick={() => remove.mutate(c.provider)} aria-label={`Disconnect ${c.name}`}>Disconnect</button>
                : open !== c.provider && <button type="button" className="button-quiet shrink-0" aria-label={`Connect ${c.name}`} onClick={() => { if (data.hasPassword) setOpen(c.provider); else go.mutate({ provider: c.provider, body: { for: 'connect' } }); }}>Connect</button>}
            </div>
            {open === c.provider && !c.label && (
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); go.mutate({ provider: c.provider, body: { for: 'connect', password: String(new FormData(e.currentTarget).get('password')) } }); }}>
                <Field label="Your Encorr password" hint="To make sure it is you." name="password" type="password" autoComplete="current-password" required autoFocus />
                <div className="flex gap-3"><button type="submit" className="button" disabled={go.isPending || go.isSuccess}>Continue to {c.name}</button><button type="button" className="button-quiet" onClick={() => setOpen(null)}>Cancel</button></div>
              </form>
            )}
          </li>
        ))}
      </ul>
      <Problem error={go.error} />
    </section>
  );
}

function FollowedArtists() {
  const list = useFollowing();
  const follow = useFollow();
  return (
    <section className="panel">
      <h2 className="text-lg font-semibold">Artists you follow</h2>
      <p className="mb-2 text-sm text-gray-400">Their new albums appear on Discover. Only you can see this list.</p>
      <Problem error={list.error ?? follow.error} />
      {list.data?.artists.length === 0 && <p className="text-gray-300">Nobody yet. Open an artist and press Follow.</p>}
      <ul className="max-h-96 divide-y divide-gray-700 overflow-y-auto">
        {list.data?.artists.map((a) => (
          <li key={a.id} className="flex items-center gap-4 py-2">
            <Link to={`/artist/${a.id}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg font-medium underline-offset-4 hover:underline"><Art src={a.image} round className="w-10 shrink-0" /><span className="min-w-0 wrap-anywhere">{a.name}</span></Link>
            <button type="button" className="button-quiet shrink-0" disabled={follow.isPending} onClick={() => follow.mutate({ id: a.id, on: false })} aria-label={`Unfollow ${a.name}`}>Unfollow</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const seesPeople = (u: User) => can(u, 'people.manage') || can(u, 'people.invite');
export const seesSettings = (u: User) => can(u, 'settings.manage') || can(u, 'activity.view');

/** Running Encorr is not part of everyday use, so it lives here and not in the menu. */
function Manage({ user }: { user: User }) {
  const links = [...(seesPeople(user) ? [{ to: '/people', label: 'People', Icon: UsersRound }] : []), ...(seesSettings(user) ? [{ to: '/settings', label: 'Settings', Icon: Settings }] : [])];
  if (!links.length) return null;
  return (
    <nav aria-label="Manage Encorr" className="panel divide-y divide-gray-700 overflow-hidden p-0">
      {links.map(({ to, label, Icon }) => <Link key={to} to={to} className="flex min-h-14 items-center gap-4 px-5 font-medium transition-colors -outline-offset-2 hover:bg-white/5"><Icon size={20} className="text-brand-light" aria-hidden />{label}<ChevronRight size={20} className="ml-auto text-gray-500" aria-hidden /></Link>)}
    </nav>
  );
}

export function AccountPage({ user }: { user: User }) {
  const client = useQueryClient();
  useTitle('Account');
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => api<{ sessions: Device[] }>('/me/sessions') });
  const connections = useQuery({ queryKey: ['connections'], queryFn: () => api<Connections>('/me/connections') });
  const signOut = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => { forgetSearches(user.id); client.clear(); location.assign('/'); } });
  const end = useMutation({ mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' }), onSettled: () => client.invalidateQueries({ queryKey: ['devices'] }) });
  const change = useMutation({ mutationFn: (body: unknown) => api('/me/password', { method: 'POST', body }), onSuccess: () => client.invalidateQueries({ queryKey: ['devices'] }) });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    change.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() });
  };

  return (
    <div className="max-w-2xl space-y-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0"><h1 className="text-2xl font-bold wrap-anywhere">{user.name}</h1><p className="text-gray-400 wrap-anywhere">{user.email} · {user.group}</p></div>
        <button type="button" className="button-quiet" onClick={() => signOut.mutate()} disabled={signOut.isPending}><LogOut size={18} aria-hidden />Sign out</button>
      </header>
      <Problem error={signOut.error} />
      <Manage user={user} />
      <FollowedArtists />
      {!!connections.data?.connections.length && <ConnectedAccounts data={connections.data} />}
      {connections.data?.hasPassword === false ? <section className="panel"><h2 className="text-lg font-semibold">Password</h2><p className="text-gray-300">You sign in with a connected account, so you have no password here. Ask an admin for a password reset link if you want one.</p></section> : <section className="panel">
        <h2 className="text-lg font-semibold">Change password</h2>
        <p className="mb-4 text-sm text-gray-400">This signs you out on every other device.</p>
        <form onSubmit={submit} className="space-y-4">
          <input type="hidden" autoComplete="username" value={user.email} readOnly />
          <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
          <Field label="New password" hint="At least 10 characters." name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
          <Problem error={change.error} />
          {change.isSuccess && <p role="status" className="text-green-300">Password changed.</p>}
          <button type="submit" className="button" disabled={change.isPending}>Change password</button>
        </form>
      </section>}
      <section className="panel">
        <h2 className="mb-2 text-lg font-semibold">Signed-in devices</h2>
        <Problem error={devices.error ?? end.error} />
        <ul className="divide-y divide-gray-700">
          {devices.data?.sessions.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{deviceName(d.userAgent)}{d.current && <span className="ml-2 rounded-full bg-brand text-ink px-2 py-0.5 text-xs">This device</span>}</p>
                <p className="text-sm text-gray-400 wrap-anywhere">{d.ip} · last used {when.format(d.lastSeenAt)}</p>
              </div>
              {!d.current && <button type="button" className="button-quiet shrink-0" onClick={() => end.mutate(d.id)} disabled={end.isPending} aria-label={`Sign out ${deviceName(d.userAgent)}`}>Sign out</button>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
