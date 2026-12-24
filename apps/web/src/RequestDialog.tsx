import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, canManage, type RequestOptions, type User } from './api.ts';
import { Problem, Select } from './ui.tsx';

export interface Wanted { kind: 'album' | 'artist'; id: number; title: string; artist: string; image: string; albumCount?: number }

export function RequestDialog({ item, user, onClose }: { item: Wanted; user: User; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const manage = canManage(user);
  const [monitor, setMonitor] = useState<'all' | 'future'>('all');
  const [changed, setChanged] = useState<Partial<RequestOptions['defaults']>>({});
  const options = useQuery({ queryKey: ['request-options'], queryFn: () => api<RequestOptions>('/request-options'), enabled: manage });
  const send = useMutation({
    mutationFn: () => api('/requests', { method: 'POST', body: { kind: item.kind, id: item.id, ...(item.kind === 'artist' ? { monitor } : {}), ...(Object.keys(changed).length ? { options: changed } : {}) } }),
    onSuccess: async () => {
      dialog.current?.close();
      await Promise.all(['requests', 'album', 'artist', 'search'].map((k) => client.invalidateQueries({ queryKey: [k] })));
    },
  });
  useEffect(() => { dialog.current?.showModal(); }, []);
  const o = options.data;

  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }} aria-labelledby="request-title"
      className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-gray-700 bg-gray-800 text-gray-100 backdrop:bg-black/70 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-lg sm:rounded-2xl">
      <form onSubmit={(e) => { e.preventDefault(); send.mutate(); }} className="space-y-5 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <header className="flex items-start gap-4">
          {item.image && <img src={item.image} alt="" className={`size-20 object-cover ${item.kind === 'artist' ? 'rounded-full' : 'rounded-lg'}`} />}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-indigo-300">{item.kind === 'album' ? 'Request album' : 'Request artist'}</p>
            <h2 id="request-title" className="text-xl font-bold wrap-anywhere">{item.title}</h2>
            {item.kind === 'album' && <p className="text-gray-300 wrap-anywhere">{item.artist}</p>}
          </div>
          <button type="button" onClick={() => dialog.current?.close()} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-gray-700" aria-label="Close"><X size={20} aria-hidden /></button>
        </header>
        {item.kind === 'artist' && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">What should be added?</legend>
            {([['all', 'All albums', `Up to ${item.albumCount ?? 0} albums, plus new ones as they come out.`], ['future', 'New releases only', 'Nothing now. Albums are added as they come out.']] as const).map(([value, label, hint]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-gray-600 p-3 has-checked:border-indigo-400 has-checked:bg-indigo-950/60">
                <input type="radio" name="monitor" checked={monitor === value} onChange={() => setMonitor(value)} className="mt-1 size-4 accent-indigo-500" />
                <span><span className="font-medium">{label}</span><span className="block text-sm text-gray-300">{hint}</span></span>
              </label>
            ))}
          </fieldset>
        )}
        {manage && o && (
          <details className="rounded-lg border border-gray-600 px-4">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">Change Lidarr options</summary>
            <div className="space-y-4 pb-4">
              <p className="text-sm text-gray-300">These apply to artists that are new to Lidarr. Existing artists keep their own.</p>
              <Select label="Quality profile" value={changed.qualityProfileId ?? o.defaults.qualityProfileId} onChange={(v) => setChanged({ ...changed, qualityProfileId: Number(v) })} options={o.qualityProfiles.map((p) => [p.id, p.name])} />
              <Select label="Metadata profile" value={changed.metadataProfileId ?? o.defaults.metadataProfileId} onChange={(v) => setChanged({ ...changed, metadataProfileId: Number(v) })} options={o.metadataProfiles.map((p) => [p.id, p.name])} />
              <Select label="Folder" value={changed.rootFolder ?? o.defaults.rootFolder} onChange={(v) => setChanged({ ...changed, rootFolder: v })} options={o.rootFolders.map((f) => [f.path, f.name])} />
            </div>
          </details>
        )}
        {manage && options.isError && <p className="text-sm text-amber-200">{options.error.message} You can still send this request, and it will wait until Lidarr is ready.</p>}
        {!manage && <p className="text-sm text-gray-300">An admin will look at your request before it is downloaded.</p>}
        <Problem error={send.error} />
        <button type="submit" className="button w-full" disabled={send.isPending}>{send.isPending ? 'Requesting…' : 'Request'}</button>
      </form>
    </dialog>
  );
}
