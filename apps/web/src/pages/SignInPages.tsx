import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, type Provider } from '../api.ts';
import { Logo } from '../App.tsx';
import { Field, Problem, useTitle } from '../ui.tsx';

export function EntryForm({ title, intro, path, action, next, wait, others, children }: { title: string; intro: string; path: string; action: string; next?: string; wait?: boolean; others?: ReactNode; children: ReactNode }) {
  useTitle(title);
  const client = useQueryClient();
  const navigate = useNavigate();
  const send = useMutation({
    mutationFn: (body: unknown) => api(path, { method: 'POST', body }),
    onSuccess: async () => {
      // `wait` stays on this page until the app knows who has signed in, so the sign-in page does not flash up.
      if (next && !wait) navigate(next, { replace: true });
      await client.invalidateQueries({ queryKey: ['status'] });
      if (next && wait) navigate(next, { replace: true });
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    send.mutate(Object.fromEntries(new FormData(e.currentTarget)));
  };
  return (
    <main className="grid min-h-dvh place-items-center bg-linear-to-b from-brand-deep/60 to-gray-900 p-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-2xl border border-gray-700 bg-gray-800/70 p-6 sm:p-8">
        <Logo />
        <div><h1 className="text-2xl font-bold">{title}</h1><p className="mt-1 text-gray-300">{intro}</p></div>
        {children}
        <Problem error={send.error} />
        <button type="submit" className="button w-full" disabled={send.isPending || send.isSuccess}>{send.isPending ? 'One moment…' : action}</button>
        {others}
      </form>
    </main>
  );
}

/** Asks Encorr where to go, then leaves for Plex or the sign-in service. */
export const useOutside = () => useMutation({
  mutationFn: ({ provider, body }: { provider: Provider; body: unknown }) => api<{ url: string }>(`/sign-in/${provider}/start`, { method: 'POST', body }),
  onSuccess: (r) => { location.assign(r.url); },
});

export interface Outside { plex: boolean; oidc: string | null }
/** The other ways in, under a form. */
export function OtherWays({ plex, oidc, verb, body }: Outside & { verb: string; body: unknown }) {
  const go = useOutside();
  const ways = [...(plex ? [['plex', 'Plex'] as const] : []), ...(oidc ? [['oidc', oidc] as const] : [])];
  if (!ways.length) return null;
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-3 text-sm text-gray-400 before:h-px before:flex-1 before:bg-gray-700 after:h-px after:flex-1 after:bg-gray-700">or</p>
      {ways.map(([provider, name]) => <button key={provider} type="button" className="button-quiet w-full" disabled={go.isPending || go.isSuccess} onClick={() => go.mutate({ provider, body })}>{verb} with {name}</button>)}
      <Problem error={go.error} />
    </div>
  );
}

export const LoginPage = (ways: Outside) => (
  <EntryForm title="Sign in" intro="Use your Encorr account to search and request music." path="/auth/login" action="Sign in" others={<OtherWays {...ways} verb="Sign in" body={{ for: 'signin' }} />}>
    <Field label="Email" name="email" type="email" autoComplete="username" required autoFocus />
    <Field label="Password" name="password" type="password" autoComplete="current-password" required />
  </EntryForm>
);

export const SetupPage = () => (
  <EntryForm title="Set up Encorr" intro="Create the admin account. The setup code is in the Encorr log, so only someone with access to the server can do this." path="/setup" action="Create admin account" next="/settings">
    <Field label="Setup code" name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX" required autoFocus />
    <Field label="Your name" name="name" autoComplete="name" maxLength={80} required />
    <Field label="Email" name="email" type="email" autoComplete="username" required />
    <Field label="Password" hint="At least 10 characters." name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
  </EntryForm>
);
