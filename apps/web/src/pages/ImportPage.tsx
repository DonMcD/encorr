import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileUp } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MOST_SONGS, songsFromSpotify } from '../../../../packages/shared/src/playlist.ts';
import { api, can, type ImportData, type ImportResult, type MyRequests, type User } from '../api.ts';
import { Art, StatusBadge } from '../components.tsx';
import { Field, PageState, Problem, refreshRequests, useTitle } from '../ui.tsx';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MAX_FILE = 10_000_000;

async function sendFile(file: File) {
  const read = file.size <= MAX_FILE ? songsFromSpotify(await file.text()) : null;
  if (!read) throw new Error('Encorr cannot read that file. Choose the .csv file from Exportify. If you have a .zip file, open it first and choose one playlist.');
  if (!read.songs.length) throw new Error('There are no songs in that file.');
  return api('/import/file', { method: 'POST', body: read });
}

function Start({ youtube, user }: { youtube: boolean; user: User }) {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: ['import'] });
  const file = useMutation({ mutationFn: sendFile, onSuccess });
  const link = useMutation({ mutationFn: (l: string) => api('/import/youtube', { method: 'POST', body: { link: l } }), onSuccess });
  const outside = { target: '_blank', rel: 'noreferrer', className: 'underline underline-offset-4' };
  return (
    <>
      <p className="text-gray-300">Encorr finds the albums your songs are on. You choose which ones to request. Up to {MOST_SONGS} songs are read from each playlist.</p>
      <section className="panel space-y-4">
        <h2 className="text-lg font-semibold">Spotify</h2>
        <ol className="list-decimal space-y-1 pl-5 text-gray-300">
          <li>Open <a href="https://exportify.app/" {...outside}>Exportify</a>, a free tool that is not part of Encorr, and sign in with Spotify.</li>
          <li>Press Export beside your playlist. This saves a .csv file.</li>
          <li>Choose that file here.</li>
        </ol>
        <label className={`button w-full cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand sm:w-auto ${file.isPending ? 'opacity-60' : ''}`}>
          <FileUp size={20} aria-hidden />{file.isPending ? 'Reading…' : 'Choose file'}
          <input type="file" accept=".csv,text/csv" className="sr-only" disabled={file.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f) file.mutate(f); e.target.value = ''; }} />
        </label>
        <Problem error={file.error} />
      </section>
      <section className="panel space-y-4">
        <h2 className="text-lg font-semibold">YouTube</h2>
        {youtube ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); link.mutate(String(new FormData(e.currentTarget).get('link'))); }}>
            <Field label="Playlist link" hint="From YouTube or YouTube Music. The playlist must be public or unlisted." name="link" inputMode="url" placeholder="https://www.youtube.com/playlist?list=…" autoComplete="off" maxLength={1000} required />
            <Problem error={link.error} />
            <button type="submit" className="button w-full sm:w-auto" disabled={link.isPending}>{link.isPending ? 'Reading…' : 'Import'}</button>
          </form>
        ) : <p className="text-gray-300">{can(user, 'settings.manage') ? <>Not turned on yet. Add a key in <Link to="/settings/youtube" className="underline underline-offset-4">Server settings</Link>.</> : 'Not turned on yet. An admin can turn it on.'}</p>}
      </section>
    </>
  );
}

function Choose({ job, again }: { job: NonNullable<ImportData['job']>; again: () => void }) {
  const client = useQueryClient();
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const mine = useQuery({ queryKey: ['my-requests'], queryFn: () => api<MyRequests>('/me/requests'), staleTime: 0 });
  const free = job.albums.filter((a) => !a.status);
  const picked = free.filter((a) => chosen.has(a.id)).map((a) => a.id);
  const send = useMutation({
    mutationFn: () => api<ImportResult>('/import/request', { method: 'POST', body: { albums: picked } }),
    onSuccess: () => { setChosen(new Set()); return refreshRequests(client); },
  });
  const left = mine.data?.limit?.left;
  const over = left !== undefined && picked.length > left;
  const toggle = (id: number) => { send.reset(); setChosen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; }); };
  const all = picked.length === free.length;
  return (
    <>
      <p className="text-gray-300">Found {plural(job.albums.length, 'album')} from {plural(job.total, 'song')}. Lidarr can only get whole albums, so choose the ones you want.</p>
      {job.cut && <p className="text-amber-200">This playlist is longer than {MOST_SONGS} songs. Only the first {MOST_SONGS} were read.</p>}
      {job.hidden > 0 && <p className="text-gray-300">{plural(job.hidden, 'video')} could not be read, usually because they are private or deleted.</p>}
      {free.length > 1 && <button type="button" className="button-quiet" onClick={() => { send.reset(); setChosen(new Set(all ? [] : free.map((a) => a.id))); }}>{all ? 'Choose none' : `Choose all ${free.length}`}</button>}
      <ul className="-mx-3 space-y-1">
        {job.albums.map((a) => (
          <li key={a.id}>
            <label className={`flex min-h-11 items-center gap-4 rounded-2xl p-3 transition-colors ${a.status ? '' : 'cursor-pointer hover:bg-white/5 has-checked:bg-white/8'}`}>
              <input type="checkbox" className={`tick ${a.status ? 'invisible' : ''}`} disabled={!!a.status || send.isPending} checked={!a.status && chosen.has(a.id)} onChange={() => toggle(a.id)} />
              <Art src={a.image} className="w-16 shrink-0" />
              <span className="min-w-0 flex-1"><span className="block font-semibold wrap-anywhere">{a.title}</span><span className="block text-sm text-gray-300 wrap-anywhere">{a.artist}</span>
                <span className="line-clamp-2 text-sm text-gray-400 wrap-anywhere">{plural(a.songs.length, 'song')}: {a.songs.join(', ')}</span>
                {a.status && <span className="mt-1 block"><StatusBadge status={a.status} /></span>}</span>
            </label>
          </li>
        ))}
      </ul>
      {job.missing.length > 0 && (
        <details className="fold">
          <summary>{plural(job.missing.length, 'song')} not found</summary>
          <ul className="space-y-1 pb-4 text-gray-300">{job.missing.map((s, i) => <li key={i} className="wrap-anywhere">{s.title} · {s.artist}</li>)}</ul>
        </details>
      )}
      <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] space-y-3 rounded-3xl bg-gray-700/80 p-3 shadow-2xl shadow-black/50 backdrop-blur-xl md:bottom-4">
        <Problem error={send.error} />
        <div role="status" className="space-y-1 px-2 empty:hidden">
          {send.data && send.data.requested > 0 && <p className="text-green-300">Requested {plural(send.data.requested, 'album')}. <Link to="/requests" className="underline underline-offset-4">See requests</Link></p>}
          {send.data?.problem && <p className="text-amber-200">{send.data.problem} The rest were not requested.</p>}
        </div>
        {left !== undefined && <p className={`px-2 text-sm ${over ? 'text-amber-200' : 'text-gray-300'}`}>You have {plural(left, 'request')} left.{over && ` Choose ${left === 0 ? 'again later' : `${left} or fewer`}.`}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" className="button flex-1 px-4 whitespace-nowrap sm:flex-none sm:px-5" disabled={!picked.length || over || send.isPending} onClick={() => send.mutate()}>{send.isPending ? 'Requesting…' : picked.length ? `Request ${plural(picked.length, 'album')}` : 'Request albums'}</button>
          <button type="button" className="button-quiet flex-1 px-4 whitespace-nowrap sm:flex-none sm:px-5" disabled={send.isPending} onClick={again}>Import another</button>
        </div>
      </div>
    </>
  );
}

export function ImportPage({ user }: { user: User }) {
  useTitle('Import a playlist');
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['import'], queryFn: () => api<ImportData>('/import'), refetchInterval: (query) => (query.state.data?.job?.state === 'working' ? 1000 : false) });
  const drop = useMutation({ mutationFn: () => api('/import', { method: 'DELETE' }), onSuccess: () => client.invalidateQueries({ queryKey: ['import'] }) });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const { job, youtube } = q.data;
  const again = () => drop.mutate();
  return (
    <div className="max-w-3xl space-y-6">
      <div><Link to="/requests" aria-label="Back to requests" className="mt-[max(0.75rem,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/15"><ArrowLeft size={20} aria-hidden /></Link>
        <h1 className="mt-4 text-4xl font-bold">Import a playlist</h1></div>
      <Problem error={drop.error} />
      {!job ? <Start youtube={youtube} user={user} />
        : job.state === 'working' ? (
          <section className="panel space-y-4">
            <p id="import-progress">Finding albums… {job.done} of {plural(job.total, 'song')}</p>
            <progress aria-labelledby="import-progress" value={job.done} max={job.total} className="h-2 w-full overflow-hidden rounded-full accent-brand" />
            <p className="text-sm text-gray-400">You can leave this page and come back within an hour.</p>
            <button type="button" className="button-quiet" onClick={again}>Cancel</button>
          </section>
        ) : job.state === 'failed' ? <div className="space-y-4"><Problem error={new Error(job.error)} /><button type="button" className="button-quiet" onClick={again}>Start again</button></div>
        : <Choose job={job} again={again} />}
    </div>
  );
}
