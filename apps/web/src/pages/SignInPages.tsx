import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api.ts';
import { Logo } from '../App.tsx';
import { Field, Problem } from '../ui.tsx';

export function EntryForm({ title, intro, path, action, next, wait, children }: { title: string; intro: string; path: string; action: string; next?: string; wait?: boolean; children: ReactNode }) {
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
    <main className="grid min-h-dvh place-items-center bg-linear-to-b from-indigo-950/60 to-gray-900 p-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-2xl border border-gray-700 bg-gray-800/70 p-6 sm:p-8">
        <Logo />
        <div><h1 className="text-2xl font-bold">{title}</h1><p className="mt-1 text-gray-300">{intro}</p></div>
        {children}
        <Problem error={send.error} />
        <button type="submit" className="button w-full" disabled={send.isPending || send.isSuccess}>{send.isPending ? 'One moment…' : action}</button>
      </form>
    </main>
  );
}

export const LoginPage = () => (
  <EntryForm title="Sign in" intro="Use your Encorr account to search and request music." path="/auth/login" action="Sign in">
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
