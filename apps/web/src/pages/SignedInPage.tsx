import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api.ts';
import { Note } from './JoinPage.tsx';

/** Where Plex and other sign-in services send people back to. */
export function SignedInPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const started = useRef(false);
  const finish = useMutation({
    mutationFn: () => api<{ next: string; servers?: { id: string; name: string }[] }>('/sign-in/finish', { method: 'POST', body: { search } }),
    onSuccess: async (r) => {
      if (r.servers) client.setQueryData(['plex-servers'], r.servers);
      await client.invalidateQueries({ queryKey: ['status'] });
      navigate(r.next, { replace: true });
    },
  });
  useEffect(() => {
    // The answer works once, so it must not be sent twice.
    if (!started.current) { started.current = true; finish.mutate(); }
  }, [finish]);
  if (finish.isError) return <Note title="Sign-in did not work" text={finish.error.message} />;
  return <p role="status" className="grid min-h-dvh place-items-center text-gray-300">Signing you in…</p>;
}
