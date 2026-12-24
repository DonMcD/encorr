import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import type { FormEvent } from 'react';
import { api, type Device, type User } from '../api.ts';
import { Field, Problem } from '../ui.tsx';

const ROLES = { admin: 'Admin', manager: 'Manager', user: 'Member' };
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A rough name such as "Safari on iPhone", good enough to recognise your own device. */
function deviceName(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Unknown browser';
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return system ? `${browser} on ${system}` : browser;
}

export function AccountPage({ user }: { user: User }) {
  const client = useQueryClient();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => api<{ sessions: Device[] }>('/me/sessions') });
  const signOut = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => { client.clear(); location.assign('/'); } });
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
        <div className="min-w-0"><h1 className="text-2xl font-bold wrap-anywhere">{user.name}</h1><p className="text-gray-400 wrap-anywhere">{user.email} · {ROLES[user.role]}</p></div>
        <button type="button" className="button-quiet" onClick={() => signOut.mutate()} disabled={signOut.isPending}><LogOut size={18} aria-hidden />Sign out</button>
      </header>
      <Problem error={signOut.error} />
      <section className="panel">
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
      </section>
      <section className="panel">
        <h2 className="mb-2 text-lg font-semibold">Signed-in devices</h2>
        <Problem error={devices.error ?? end.error} />
        <ul className="divide-y divide-gray-700">
          {devices.data?.sessions.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{deviceName(d.userAgent)}{d.current && <span className="ml-2 rounded-full bg-indigo-600 px-2 py-0.5 text-xs">This device</span>}</p>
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
