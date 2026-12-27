import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check as Tick, ListPlus, RotateCw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, can, type LidarrChoice, type MyRequests, type RequestList, type RequestOptions, type RequestView, type User } from '../api.ts';
import { Art, StatusBadge } from '../components.tsx';
import { Tabs } from '../Tabs.tsx';
import { Field, LidarrFields, Menu, PageState, Problem, refreshRequests, Sheet, useTitle } from '../ui.tsx';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
/** “today” or “3 days ago” for the last week, then the date. */
function when(at: number): string {
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(new Date()) - midnight(new Date(at))) / 86_400_000);
  return days >= 0 && days < 7 ? ago.format(-days, 'day') : day.format(at);
}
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
      <button type="submit" className="button w-full bg-red-700 text-white hover:bg-red-600" disabled={act.isPending}>Decline</button>
    </form>
  );
}

function MatchForm({ r, close }: { r: RequestView; close: () => void }) {
  const act = useAct(r.id, close);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: '/match', body: { link: String(new FormData(e.currentTarget).get('link')) } }); }}>
      <p className="text-gray-300">Encorr could not tell which album this is. Find it on <a href={`https://musicbrainz.org/search?${new URLSearchParams({ query: `${r.title} ${r.artist}`, type: 'release_group' })}`} target="_blank" rel="noreferrer" className="text-brand-light underline underline-offset-4">MusicBrainz</a>, then paste the address of its page here.</p>
      <Field label="MusicBrainz link" name="link" placeholder="https://musicbrainz.org/release-group/…" autoComplete="off" required />
      <Problem error={act.error} />
      <button type="submit" className="button w-full" disabled={act.isPending}>Use this album</button>
    </form>
  );
}

function RemoveForm({ r, close, cancels }: { r: RequestView; close: () => void; cancels: boolean }) {
  const act = useAct(r.id, close);
  return (
    <div className="space-y-4">
      <p className="text-gray-300">{cancels ? 'It will not be downloaded.' : 'This only removes it from Encorr. The music stays in Lidarr.'}</p>
      <Problem error={act.error} />
      <button type="button" className="button w-full bg-red-700 text-white hover:bg-red-600" disabled={act.isPending} onClick={() => act.mutate({ method: 'DELETE' })}>{cancels ? 'Cancel request' : 'Remove from list'}</button>
    </div>
  );
}

const SHEETS = { approve: 'Approve with other options', decline: 'Decline request', match: 'Find the right album', remove: 'Remove from list' };

function Row({ r, user }: { r: RequestView; user: User }) {
  const manage = can(user, 'requests.manage');
  const [sheet, setSheet] = useState<keyof typeof SHEETS | null>(null);
  const act = useAct(r.id);
  const waiting = ['pending', 'approved', 'needs_match'].includes(r.status);
  const deciding = manage && r.status === 'pending';
  const matching = manage && r.status === 'needs_match' && r.kind === 'album';
  const canRemove = (manage && !deciding) || (r.mine && waiting);
  const canRetry = manage && (r.status === 'failed' || r.status === 'needs_match' || (r.status === 'approved' && r.note !== ''));
  const detail = [r.kind === 'album' ? r.artist : r.monitor === 'all' ? 'Artist, all albums' : 'Artist, new releases', r.requestedBy.join(', '), when(r.createdAt)].filter(Boolean).join(' · ');
  return (
    <li className="relative flex flex-wrap items-start gap-x-4 gap-y-3 rounded-2xl p-3 transition-colors hover:bg-white/5 sm:items-center">
      <Art src={r.image} round={r.kind === 'artist'} className="w-16 shrink-0" />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          {/* The link covers the row. The buttons are above it. */}
          <Link to={`/${r.kind}/${r.deezerId}`} className="line-clamp-2 font-semibold wrap-anywhere after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand">{r.title}</Link>
          <p className="text-sm text-gray-400 wrap-anywhere">{detail}</p>
          {r.note && <p className="mt-0.5 text-sm text-gray-300 wrap-anywhere">{r.note}</p>}
        </div>
        {!deciding && <div className="mt-1 shrink-0 sm:mt-0"><StatusBadge status={r.status} /></div>}
      </div>
      {(deciding || matching) && (
        <div className="relative order-last flex w-full gap-2 *:flex-1 sm:order-none sm:w-auto">
          {deciding && <>
            <button type="button" className="button px-4" disabled={act.isPending} onClick={() => act.mutate({ path: '/approve', body: {} })} aria-label={`Approve ${r.title}`}><Tick size={18} aria-hidden />Approve</button>
            <button type="button" className="button-quiet px-4" disabled={act.isPending} onClick={() => setSheet('decline')} aria-label={`Decline ${r.title}`}>Decline</button>
          </>}
          {matching && <button type="button" className="button-quiet px-4" onClick={() => setSheet('match')} aria-label={`Find album for ${r.title}`}><Search size={18} aria-hidden />Find album</button>}
        </div>
      )}
      <div className="relative -mr-1 w-11 shrink-0">
        <Menu label={`More for ${r.title}`} items={[
          ...(deciding ? [{ label: 'Approve with options', Icon: SlidersHorizontal, onPick: () => setSheet('approve') }] : []),
          ...(canRetry ? [{ label: 'Try again', Icon: RotateCw, onPick: () => act.mutate({ path: '/retry' }) }] : []),
          ...(canRemove ? [{ label: waiting ? 'Cancel request' : 'Remove from list', Icon: waiting ? X : Trash2, onPick: () => setSheet('remove'), danger: true }] : []),
        ]} />
      </div>
      {act.error && <div className="relative order-last w-full"><Problem error={act.error} /></div>}
      {sheet && (
        <Sheet label={sheet === 'remove' && waiting ? 'Cancel request' : SHEETS[sheet]} title={r.title} detail={r.requestedBy.length ? `Requested by ${r.requestedBy.join(', ')}` : r.kind === 'album' ? r.artist : ''} onClose={() => setSheet(null)}>
          {(close) => (sheet === 'approve' ? <ApproveForm r={r} close={close} /> : sheet === 'decline' ? <DeclineForm r={r} close={close} /> : sheet === 'match' ? <MatchForm r={r} close={close} /> : <RemoveForm r={r} close={close} cancels={waiting} />)}
        </Sheet>
      )}
    </li>
  );
}

const Loading = () => <><p role="status" className="sr-only">Loading…</p><div aria-hidden>{Array.from({ length: 6 }, (_, i) => <div key={i} className="flex items-center gap-4 p-3"><div className="size-16 animate-pulse rounded-lg bg-gray-800" /><div className="space-y-2.5"><div className="h-4 w-44 animate-pulse rounded-full bg-gray-800" /><div className="h-3 w-28 animate-pulse rounded-full bg-gray-800" /></div></div>)}</div></>;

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
  return (
    <div className="max-w-4xl pt-[max(1.5rem,env(safe-area-inset-top))] md:pt-10">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-4xl font-bold">{can(user, 'requests.view') ? 'Requests' : 'Your requests'}</h1>
        {can(user, 'request.albums') && <Link to="/import" className="button-quiet"><ListPlus size={20} aria-hidden />Import a playlist</Link>}
      </header>
      {manage && (
        <Tabs label="Show" replace tabs={[{ to: '/requests', label: 'All', on: !waiting }, { to: '/requests?show=waiting', label: `Waiting${mine.data?.waiting ? ` (${mine.data.waiting})` : ''}`, on: waiting }]} />
      )}
      {limit && <p className="-mt-2 mb-4 text-sm text-gray-400">{limit.left} of {limit.count} requests left. The limit covers the last {limit.days === 1 ? 'day' : `${limit.days} days`}.</p>}
      {!q.data && (q.error ? <PageState error={q.error} retry={() => q.refetch()} /> : <Loading />)}
      {q.data && !rows.length && (waiting
        ? <p className="py-12 text-center text-gray-300">Nothing is waiting for approval.</p>
        : <div className="py-12 text-center text-gray-300"><p className="mb-4">Nothing has been requested yet.</p><Link to="/" className="button">Find some music</Link></div>)}
      <ul className="-mx-3 space-y-1">{rows.map((r) => <Row key={r.id} r={r} user={user} />)}</ul>
      {q.hasNextPage && <button type="button" className="button-quiet mt-6 w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Show more</button>}
    </div>
  );
}
