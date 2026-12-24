import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, canManage, type RequestList, type RequestView, type User } from '../api.ts';
import { Art, StatusBadge } from '../components.tsx';
import { Field, PageState, Problem } from '../ui.tsx';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function Row({ r, user }: { r: RequestView; user: User }) {
  const client = useQueryClient();
  const manage = canManage(user);
  const [confirming, setConfirming] = useState(false);
  const act = useMutation({
    mutationFn: ({ method = 'POST', path = '', body }: { method?: string; path?: string; body?: unknown }) => api(`/requests/${r.id}${path}`, { method, ...(body ? { body } : {}) }),
    onSuccess: () => Promise.all(['requests', 'album', 'artist', 'search'].map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });
  const waiting = ['pending', 'approved', 'needs_match'].includes(r.status);
  const canRemove = manage || (r.mine && waiting);
  const canRetry = manage && (r.status === 'failed' || r.status === 'needs_match' || (r.status === 'approved' && r.note !== ''));
  return (
    <li className="panel space-y-3 p-4">
      <div className="flex gap-4">
        <Link to={`/${r.kind}/${r.deezerId}`} aria-hidden tabIndex={-1} className="shrink-0"><Art src={r.image} round={r.kind === 'artist'} className="w-20 sm:w-24" /></Link>
        <div className="min-w-0 flex-1 space-y-1">
          <Link to={`/${r.kind}/${r.deezerId}`} className="flex min-h-11 items-center text-lg font-semibold underline-offset-4 wrap-anywhere hover:underline">{r.title}</Link>
          <p className="text-sm text-gray-300 wrap-anywhere">{r.kind === 'album' ? r.artist : r.monitor === 'all' ? 'Artist · all albums' : 'Artist · new releases'}</p>
          <StatusBadge status={r.status} />
          <p className="text-sm text-gray-400 wrap-anywhere">{r.requestedBy.length > 0 && `${r.requestedBy.join(', ')} · `}{day.format(r.createdAt)}</p>
        </div>
      </div>
      {r.note && <p className="text-sm text-gray-300">{r.note}</p>}
      {manage && r.status === 'needs_match' && r.kind === 'album' && (
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/match', body: { link: String(new FormData(e.currentTarget).get('link')) } }); }}>
          <div className="flex-1"><Field label="MusicBrainz link" name="link" placeholder="https://musicbrainz.org/release-group/…" required /></div>
          <button type="submit" className="button" disabled={act.isPending}>Use this album</button>
        </form>
      )}
      <Problem error={act.error} />
      {(canRemove || canRetry) && (
        <div className="flex flex-wrap gap-3">
          {canRetry && <button type="button" className="button-quiet" disabled={act.isPending} onClick={() => act.mutate({ path: '/retry' })}>Try again</button>}
          {canRemove && !confirming && <button type="button" className="button-quiet" onClick={() => setConfirming(true)}>{waiting ? 'Cancel request' : 'Remove from list'}</button>}
          {confirming && <>
            <button type="button" className="button bg-red-700 hover:bg-red-600" disabled={act.isPending} onClick={() => act.mutate({ method: 'DELETE' })}>{waiting ? 'Yes, cancel it' : 'Yes, remove it'}</button>
            <button type="button" className="button-quiet" onClick={() => setConfirming(false)}>Keep it</button>
            {!waiting && <p className="w-full text-sm text-gray-300">This only removes it from Encorr. The music stays in Lidarr.</p>}
          </>}
        </div>
      )}
    </li>
  );
}

export function RequestsPage({ user }: { user: User }) {
  const q = useInfiniteQuery({
    queryKey: ['requests'], initialPageParam: '', getNextPageParam: (last: RequestList) => (last.next ? `&before=${last.next}` : undefined),
    queryFn: ({ pageParam }) => api<RequestList>(`/requests?limit=20${pageParam}`), refetchInterval: 10_000,
  });
  const rows = q.data?.pages.flatMap((p) => p.requests) ?? [];
  return (
    <div className="max-w-4xl pt-[max(1.5rem,env(safe-area-inset-top))]">
      <h1 className="mb-6 text-2xl font-bold">{canManage(user) ? 'Requests' : 'Your requests'}</h1>
      {!q.data && <PageState error={q.error} retry={() => q.refetch()} />}
      {q.data && !rows.length && <div className="py-12 text-center text-gray-300"><p className="mb-4">Nothing has been requested yet.</p><Link to="/" className="button">Find some music</Link></div>}
      <ul className="grid gap-4 lg:grid-cols-2">{rows.map((r) => <Row key={r.id} r={r} user={user} />)}</ul>
      {q.hasNextPage && <button type="button" className="button-quiet mt-6 w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Show more</button>}
    </div>
  );
}
