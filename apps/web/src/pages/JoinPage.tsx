import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api, type User } from '../api.ts';
import { Field } from '../ui.tsx';
import { Entrance, EntryForm, OtherWays, type Outside } from './SignInPages.tsx';

export const Note = ({ title, text }: { title: string; text: string }) => <Entrance title={title} intro={text} alert><Link to="/" className="button w-full">Go to Encorr</Link></Entrance>;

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
