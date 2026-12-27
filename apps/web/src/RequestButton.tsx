import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, LoaderCircle, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, can, type ItemStatus, type MyRequests, type Requested, type User } from './api.ts';
import { StatusBadge } from './components.tsx';
import { RequestDialog, useSend, type Wanted } from './RequestDialog.tsx';
import { Problem, refreshRequests } from './ui.tsx';

/** Shorter than the wait on the server, so Undo never arrives too late. */
const UNDO_FOR = 8000;

/** One tap for an album. A whole artist first asks what to add. Afterwards it shows the status, with Undo for a moment. */
export function RequestButton({ item, status, user }: { item: Wanted; status: ItemStatus; user: User }) {
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [undoable, setUndoable] = useState<number | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const album = item.kind === 'album';
  const allowed = can(user, album ? 'request.albums' : 'request.artists');
  const mine = useQuery({ queryKey: ['my-requests'], queryFn: () => api<MyRequests>('/me/requests'), enabled: allowed && !status });
  const show = (next: ItemStatus) => client.setQueryData([item.kind, String(item.id)], (old: object | undefined) => old && { ...old, status: next });
  const sent = (r: Requested) => {
    // Shown at once. The refresh that follows brings the exact state.
    show(r.request.status === 'pending' ? 'pending' : 'requested');
    setUndoable(r.undo ? r.request.id : null);
    place.current?.focus({ preventScroll: true });
    void refreshRequests(client);
  };
  const send = useSend(item, sent);
  const undo = useMutation({
    mutationFn: (id: number) => api(`/requests/${id}/undo`, { method: 'POST' }),
    onSuccess: () => { show(null); place.current?.focus({ preventScroll: true }); },
    onSettled: () => { setUndoable(null); void refreshRequests(client); },
  });
  useEffect(() => {
    if (undoable === null) return;
    const timer = setTimeout(() => setUndoable(null), UNDO_FOR);
    return () => clearTimeout(timer);
  }, [undoable]);

  const limit = mine.data?.limit;
  const press = () => { undo.reset(); if (album) send.mutate({}); else setAsking(true); };
  return (
    <>
      {/* Takes the focus when the button it held goes away. */}
      <div ref={place} tabIndex={-1} className="flex flex-wrap items-center justify-center outline-none sm:justify-start">
        <div role="status">{status && <span className="flex min-h-11 animate-appear items-center rounded-full bg-white/10 px-5"><StatusBadge status={status} /></span>}</div>
        {status && undoable !== null && <button type="button" className="ml-1 min-h-11 animate-appear rounded-full px-4 font-medium text-brand-light hover:bg-white/10" disabled={undo.isPending} onClick={() => undo.mutate(undoable)}>Undo</button>}
        {!status && allowed && <>
          <button type="button" className="button min-w-40" disabled={send.isPending || limit?.left === 0} onClick={press}>
            {send.isPending ? <LoaderCircle size={20} className="animate-spin" aria-hidden /> : <Plus size={20} aria-hidden />}{album ? 'Request' : 'Request artist'}
          </button>
          {album && can(user, 'request.options') && <button type="button" className="button-quiet ml-2 w-11 px-0" onClick={() => setAsking(true)} aria-label="Request with other options" title="Request with other options"><Ellipsis size={20} aria-hidden /></button>}
        </>}
      </div>
      {!status && allowed && limit && <p className="text-sm text-gray-400">{limit.left > 0 ? `${limit.left} of ${limit.count} requests left` : `You have used all ${limit.count} requests for the last ${limit.days === 1 ? 'day' : `${limit.days} days`}.`}</p>}
      <Problem error={send.error ?? undo.error} />
      {asking && <RequestDialog item={item} user={user} onSent={sent} onClose={() => setAsking(false)} />}
    </>
  );
}
