import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, type LidarrChoice, type MyRequests, type Requested, type RequestOptions, type User } from './api.ts';
import { LidarrFields, Problem, Sheet } from './ui.tsx';

export interface Wanted { kind: 'album' | 'artist'; id: number; title: string; artist: string; image: string; albumCount?: number }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const useSend = (item: Wanted, onSent: (r: Requested) => void) => useMutation({
  mutationFn: (choices: { monitor?: 'all' | 'future'; options?: LidarrChoice }) => api<Requested>('/requests', { method: 'POST', body: { kind: item.kind, id: item.id, ...choices } }),
  onSuccess: onSent,
});

function RequestForm({ item, user, close, onSent }: { item: Wanted; user: User; close: () => void; onSent: (r: Requested) => void }) {
  const choose = can(user, 'request.options');
  const [monitor, setMonitor] = useState<'all' | 'future'>('all');
  const [changed, setChanged] = useState<LidarrChoice>({});
  const options = useQuery({ queryKey: ['request-options'], queryFn: () => api<RequestOptions>('/request-options'), enabled: choose });
  const mine = useQuery({ queryKey: ['my-requests'], queryFn: () => api<MyRequests>('/me/requests'), staleTime: 0 });
  const send = useSend(item, (r) => { close(); onSent(r); });
  const limit = mine.data?.limit;
  const straightAway = can(user, item.kind === 'album' ? 'auto.albums' : 'auto.artists');

  return (
    <form onSubmit={(e) => { e.preventDefault(); send.mutate({ ...(item.kind === 'artist' ? { monitor } : {}), ...(Object.keys(changed).length ? { options: changed } : {}) }); }} className="space-y-5">
      {item.kind === 'artist' && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">What should be added?</legend>
          {([['all', 'All albums', `Up to ${item.albumCount ?? 0} albums, plus new ones as they come out.`], ['future', 'New releases only', 'Nothing now. Albums are added as they come out.']] as const).map(([value, label, hint]) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-transparent bg-white/5 p-3 transition-colors has-checked:border-brand has-checked:bg-brand-deep/60">
              <input type="radio" name="monitor" checked={monitor === value} onChange={() => setMonitor(value)} className="mt-1 size-4 accent-brand" />
              <span><span className="font-medium">{label}</span><span className="block text-sm text-gray-300">{hint}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {choose && options.data && (
        <details className="rounded-xl bg-white/5 px-4" open={item.kind === 'album'}>
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Change Lidarr options</summary>
          <div className="space-y-4 pb-4">
            <p className="text-sm text-gray-300">These apply to artists that are new to Lidarr. Existing artists keep their own.</p>
            <LidarrFields options={options.data} value={changed} onChange={setChanged} />
          </div>
        </details>
      )}
      {choose && options.isError && <p className="text-sm text-amber-200">{options.error.message} You can still send this request, and it will wait until Lidarr is ready.</p>}
      {mine.data && limit?.left !== 0 && <p className="text-sm text-gray-300">{straightAway ? 'This will be added straight away.' : 'Someone will look at your request before it is downloaded.'}</p>}
      {limit && (limit.left > 0
        ? <p className="text-sm text-gray-300">You have {plural(limit.left, 'request')} left. Your limit is {limit.count} every {plural(limit.days, 'day')}.</p>
        : <p className="text-sm text-amber-200">You have used all {plural(limit.count, 'request')} for the last {plural(limit.days, 'day')}. Try again later.</p>)}
      <Problem error={send.error} />
      <button type="submit" className="button w-full" disabled={send.isPending || limit?.left === 0}>{send.isPending ? 'Requesting…' : 'Request'}</button>
    </form>
  );
}

export function RequestDialog({ item, user, onSent, onClose }: { item: Wanted; user: User; onSent: (r: Requested) => void; onClose: () => void }) {
  return (
    <Sheet label={item.kind === 'album' ? 'Request album' : 'Request artist'} title={item.title} {...(item.kind === 'album' ? { detail: item.artist } : {})} onClose={onClose}
      image={item.image && <img src={item.image} alt="" className={`size-20 object-cover ${item.kind === 'artist' ? 'rounded-full' : 'rounded-lg'}`} />}>
      {(close) => <RequestForm item={item} user={user} close={close} onSent={onSent} />}
    </Sheet>
  );
}
