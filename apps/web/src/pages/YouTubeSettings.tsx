import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api.ts';
import { Field, PageState, Problem, Service } from '../ui.tsx';

export function YouTubeSettings() {
  const client = useQueryClient();
  const [key, setKey] = useState('');
  const q = useQuery({ queryKey: ['youtube'], queryFn: () => api<{ on: boolean }>('/settings/youtube') });
  const run = useMutation({
    mutationFn: (method: 'PUT' | 'DELETE') => api('/settings/youtube', { method, ...(method === 'PUT' ? { body: { key } } : {}) }),
    onSuccess: () => { setKey(''); return Promise.all(['youtube', 'import'].map((k) => client.invalidateQueries({ queryKey: [k] }))); },
  });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const { on } = q.data;
  return (
    <Service title="YouTube playlists" on={on} intro="Lets people import public and unlisted playlists. It needs a free key from Google." open><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate('PUT'); }}>
      <ol className="list-decimal space-y-1 pl-5 text-gray-300">
        <li>Open the <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer" className="underline underline-offset-4">YouTube Data API</a> page, create a project if asked, and press Enable.</li>
        <li>Open Credentials, then Create credentials → API key.</li>
        <li>Paste the key here.</li>
      </ol>
      <Field label="API key" type="password" value={key} onChange={(e) => { run.reset(); setKey(e.target.value); }} autoComplete="off" required placeholder={on ? 'Saved. Enter a new one to replace it.' : ''} />
      <Problem error={run.error} />
      {run.isSuccess && <p role="status" className="text-green-300">{run.variables === 'PUT' ? 'The key works and is saved.' : 'Turned off.'}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="button" disabled={run.isPending}>Save</button>
        {on && <button type="button" className="button-quiet" disabled={run.isPending} onClick={() => run.mutate('DELETE')}>Turn off</button>}
      </div>
    </form></Service>
  );
}
