import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check as Tick, ListPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, can, type LidarrChoice, type MyRequests, type RequestList, type RequestOptions, type RequestView, type User } from '../api.ts';
import { Art, StatusBadge } from '../components.tsx';
import { Field, LidarrFields, PageState, Problem, refreshRequests, Sheet, useTitle } from '../ui.tsx';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
type Act = { method?: string; path?: string; body?: unknown };

const useAct = (id: number, done?: () => void) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ method = 'POST', path = '', body }: Act) => api(`/requests/${id}${path}`, { method, ...(body ? { body } : {}) }),
    onSuccess: () => done?.(),
    // Also after an error: someone else may have decided it first.
    onSettled: () => refreshRequests(client),
  });
};

function ApproveForm({ r, close }: { r: RequestView; close: () => void }) {
  const [changed, setChanged] = useState<LidarrChoice>({});
  const options = useQuery({ queryKey: ['request-options', r.id], queryFn: () => api<RequestOptions>(`/request-options?request=${r.id}`), staleTime: 0 });
  const act = useAct(r.id, close);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/approve', body: Object.keys(changed).length ? { options: changed } : {} }); }}>
      <p className="text-sm text-gray-300">These apply to artists that are new to Lidarr. Existing artists keep their own.</p>
      {options.data ? <LidarrFields options={options.data} value={changed} onChange={setChanged} /> : options.isError ? <Problem error={options.error} /> : <p className="text-gray-300">Loading…</p>}
      <Problem error={act.error} />
      <button type="submit" className="button w-full" disabled={act.isPending || !options.data}>Approve</button>
    </form>
  );
}

function DeclineForm({ r, close }: { r: RequestView; close: () => void }) {
  const act = useAct(r.id, close);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/decline', body: { reason: String(new FormData(e.currentTarget).get('reason')) } }); }}>
      <Field label="Reason (optional)" hint="The person who asked will see this." name="reason" maxLength={300} autoComplete="off" />
      <Problem error={act.error} />
      <button type="submit" className="button w-full bg-red-700 hover:bg-red-600" disabled={act.isPending}>Decline</button>
    </form>
  );
}

function Row({ r, user }: { r: RequestView; user: User }) {
  const manage = can(user, 'requests.manage');
  const [confirming, setConfirming] = useState(false);
  const [sheet, setSheet] = useState<'approve' | 'decline' | null>(null);
  const act = useAct(r.id);
  const waiting = ['pending', 'approved', 'needs_match'].includes(r.status);
  const deciding = manage && r.status === 'pending';
  const canRemove = (manage && !deciding) || (r.mine && waiting);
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
      {r.note && <p className="text-sm text-gray-300 wrap-anywhere">{r.note}</p>}
      {manage && r.status === 'needs_match' && r.kind === 'album' && (
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/match', body: { link: String(new FormData(e.currentTarget).get('link')) } }); }}>
          <div className="flex-1"><Field label="MusicBrainz link" name="link" placeholder="https://musicbrainz.org/release-group/…" required /></div>
          <button type="submit" className="button" disabled={act.isPending}>Use this album</button>
        </form>
      )}
      <Problem error={act.error} />
      {deciding && !confirming && (
        <div className="flex flex-wrap gap-3">
          <button type="button" className="button" disabled={act.isPending} onClick={() => act.mutate({ path: '/approve', body: {} })} aria-label={`Approve ${r.title}`}><Tick size={18} aria-hidden />Approve</button>
          <button type="button" className="button-quiet" onClick={() => setSheet('decline')} aria-label={`Decline ${r.title}`}><X size={18} aria-hidden />Decline</button>
          <button type="button" className="button-quiet" onClick={() => setSheet('approve')} aria-label={`Lidarr options for ${r.title}`}>Options</button>
        </div>
      )}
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
      {sheet && (
        <Sheet label={sheet === 'approve' ? 'Approve with these options' : 'Decline request'} title={r.title} detail={r.requestedBy.length ? `Requested by ${r.requestedBy.join(', ')}` : ''} onClose={() => setSheet(null)}>
          {(close) => (sheet === 'approve' ? <ApproveForm r={r} close={close} /> : <DeclineForm r={r} close={close} />)}
        </Sheet>
      )}
    </li>
  );
}

export function RequestsPage({ user }: { user: User }) {
  useTitle('Requests');
  const manage = can(user, 'requests.manage');
  const [params] = useSearchParams();
  const waiting = manage && params.get('show') === 'waiting';
  const mine = useQuery({ queryKey: ['my-requests'], queryFn: () => api<MyRequests>('/me/requests') });
  const q = useInfiniteQuery({
    queryKey: ['requests', waiting], initialPageParam: '', getNextPageParam: (last: RequestList) => (last.next ? `&before=${last.next}` : undefined),
    queryFn: ({ pageParam }) => api<RequestList>(`/requests?limit=20${waiting ? '&waiting=1' : ''}${pageParam}`), refetchInterval: 10_000,
  });
  const rows = q.data?.pages.flatMap((p) => p.requests) ?? [];
  const limit = mine.data?.limit;
  const tab = (on: boolean) => `inline-flex min-h-11 items-center rounded-full border px-4 font-medium ${on ? 'border-brand bg-brand text-ink' : 'border-gray-600 text-gray-200 hover:bg-gray-800'}`;
  return (
    <div className="max-w-4xl pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{can(user, 'requests.view') ? 'Requests' : 'Your requests'}</h1>
        {can(user, 'request.albums') && <Link to="/import" className="button-quiet"><ListPlus size={20} aria-hidden />Import a playlist</Link>}
      </header>
      {manage && (
        <nav aria-label="Show" className="mb-6 flex gap-3">
          <Link to="/requests" replace className={tab(!waiting)} aria-current={!waiting ? 'page' : undefined}>All</Link>
          <Link to="/requests?show=waiting" replace className={tab(waiting)} aria-current={waiting ? 'page' : undefined}>Waiting for approval{mine.data?.waiting ? ` (${mine.data.waiting})` : ''}</Link>
        </nav>
      )}
      {limit && <p className="-mt-3 mb-6 text-sm text-gray-300">{limit.left} of {limit.count} requests left. The limit covers the last {limit.days === 1 ? 'day' : `${limit.days} days`}.</p>}
      {!q.data && <PageState error={q.error} retry={() => q.refetch()} />}
      {q.data && !rows.length && (waiting
        ? <p className="py-12 text-center text-gray-300">Nothing is waiting for approval.</p>
        : <div className="py-12 text-center text-gray-300"><p className="mb-4">Nothing has been requested yet.</p><Link to="/" className="button">Find some music</Link></div>)}
      <ul className="grid gap-4 lg:grid-cols-2">{rows.map((r) => <Row key={r.id} r={r} user={user} />)}</ul>
      {q.hasNextPage && <button type="button" className="button-quiet mt-6 w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Show more</button>}
    </div>
  );
}
