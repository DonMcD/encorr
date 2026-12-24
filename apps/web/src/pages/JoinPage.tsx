import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api, type User } from '../api.ts';
import { Logo } from '../App.tsx';
import { Field } from '../ui.tsx';
import { EntryForm, OtherWays, type Outside } from './SignInPages.tsx';

export function Note({ title, text }: { title: string; text: string }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-linear-to-b from-indigo-950/60 to-gray-900 p-4">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-gray-700 bg-gray-800/70 p-6 sm:p-8">
        <Logo />
        <div><h1 className="text-2xl font-bold">{title}</h1><p role="alert" className="mt-1 text-gray-300">{text}</p></div>
        <Link to="/" className="button w-full">Go to Encorr</Link>
      </div>
    </main>
  );
}

/** For invite and password reset links. The secret is after the #, which browsers never send to a server. */
export function JoinPage({ user, ...ways }: { user: User | null } & Outside) {
  const token = useLocation().hash.slice(1);
  // Remembered from the start, because using the link signs the person in.
  const [before] = useState(user);
  const link = useQuery({
    queryKey: ['link', token], queryFn: () => api<{ kind: 'invite' } | { kind: 'reset'; email: string }>('/links/check', { method: 'POST', body: { token } }),
    enabled: !!token, retry: false, staleTime: Infinity, refetchOnReconnect: false,
  });
  if (!token) return <Note title="This link is not complete" text="Copy the whole link and try again." />;
  if (link.isError) return <Note title="This link does not work" text={link.error.message} />;
  if (!link.data) return <p className="grid min-h-dvh place-items-center text-gray-400">Loading…</p>;
  const password = <Field label="Password" hint="At least 10 characters." name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />;
  if (link.data.kind === 'reset') {
    return (
      <EntryForm title="Choose a new password" intro={`For ${link.data.email}. This signs you out on every other device.`} path="/links/use" action="Save and sign in" next="/" wait>
        <input type="hidden" name="token" value={token} />
        <input type="hidden" autoComplete="username" value={link.data.email} readOnly />
        {password}
      </EntryForm>
    );
  }
  if (before) return <Note title="You already have an account" text={`You are signed in as ${before.name}. Sign out first if this invite is for someone else.`} />;
  return (
    <EntryForm title="Join Encorr" intro="Create your account to search for music and request it." path="/links/use" action="Create account" next="/" wait others={<OtherWays {...ways} verb="Join" body={{ for: 'join', invite: token }} />}>
      <input type="hidden" name="token" value={token} />
      <Field label="Your name" name="name" autoComplete="name" maxLength={80} required autoFocus />
      <Field label="Email" name="email" type="email" autoComplete="username" required />
      {password}
    </EntryForm>
  );
}
