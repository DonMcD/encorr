import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Navigate, useParams } from 'react-router';
import { api, type Defaults, type LidarrOptions, type LidarrState, type User } from '../api.ts';
import { serverTabs } from '../Server.tsx';
import { Check, Field, PageState, Problem, Select, useTitle } from '../ui.tsx';
import { ActivityLog } from './ActivityLog.tsx';
import { NotificationSettings } from './NotificationSettings.tsx';
import { YouTubeSettings } from './YouTubeSettings.tsx';
import { SignInSettings } from './SignInSettings.tsx';

const space = (bytes: number | null) => (bytes === null ? '' : ` (${Math.round(bytes / 1e9).toLocaleString()} GB free)`);

/** Lidarr's own defaults for a folder make a sensible starting point. */
function startFrom(o: LidarrOptions): Defaults {
  const f = o.rootFolders[0];
  return {
    qualityProfileId: f?.qualityProfileId ?? o.qualityProfiles[0]?.id ?? 0, metadataProfileId: f?.metadataProfileId ?? o.metadataProfiles[0]?.id ?? 0,
    rootFolder: f?.path ?? '', tagIds: f?.tagIds ?? [], monitorNewItems: 'none', searchOnAdd: true, tagRequester: false,
  };
}

function LidarrForm({ state }: { state: LidarrState }) {
  const client = useQueryClient();
  const [url, setUrl] = useState(state.saved?.url ?? '');
  const [key, setKey] = useState('');
  const [options, setOptions] = useState(state.options);
  const [d, setD] = useState<Defaults | null>(state.saved?.defaults ?? null);
  const change = (c: Partial<Defaults>) => setD((old) => ({ ...old!, ...c }));
  const connection = { url, ...(key ? { key } : {}) };
  const test = useMutation({
    mutationFn: () => api<{ options: LidarrOptions }>('/settings/lidarr/test', { method: 'POST', body: connection }),
    onSuccess: (r) => { setOptions(r.options); setD((old) => old ?? startFrom(r.options)); },
  });
  const save = useMutation({
    mutationFn: () => api('/settings/lidarr', { method: 'PUT', body: { ...connection, defaults: d } }),
    onSuccess: () => { setKey(''); return Promise.all(['lidarr', 'request-options', 'requests'].map((k) => client.invalidateQueries({ queryKey: [k] }))); },
  });
  const folder = options?.rootFolders.find((f) => f.path === d?.rootFolder);
  const types = options?.metadataProfiles.find((p) => p.id === d?.metadataProfileId)?.types;
  const differs = folder && d && ((folder.qualityProfileId && folder.qualityProfileId !== d.qualityProfileId) || (folder.metadataProfileId && folder.metadataProfileId !== d.metadataProfileId) || String([...folder.tagIds].sort()) !== String([...d.tagIds].sort()));

  return (
    <>
      <form className="panel space-y-4" onSubmit={(e) => { e.preventDefault(); save.reset(); test.mutate(); }}>
        <div><h2 className="text-lg font-semibold">Connection</h2><p className="text-sm text-gray-400">The API key is in Lidarr under Settings → General.</p></div>
        <Field label="Lidarr address" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.1.10:8686" autoComplete="off" required />
        <Field label="API key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" required={url !== state.saved?.url}
          placeholder={state.saved && url === state.saved.url ? 'Saved. Leave empty to keep it.' : ''} />
        <Problem error={test.error} />
        {test.isSuccess && <p role="status" className="text-green-300">Connected to Lidarr.</p>}
        <button type="submit" className="button-quiet" disabled={test.isPending}><RefreshCw size={18} aria-hidden />{test.isPending ? 'Connecting…' : options ? 'Refresh from Lidarr' : 'Test connection'}</button>
      </form>
      {options && d && (
        <form className="panel space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div><h2 className="text-lg font-semibold">Defaults for new requests</h2><p className="text-sm text-gray-400">Artists already in Lidarr keep the settings they have there.</p></div>
          {!options.rootFolders.length && <p className="text-amber-200">Lidarr has no music folder yet. Add one in Lidarr, then refresh.</p>}
          <Select label="Folder" value={d.rootFolder} onChange={(rootFolder) => change({ rootFolder })} options={options.rootFolders.map((f) => [f.path, `${f.name === f.path ? f.path : `${f.name}: ${f.path}`}${space(f.freeSpace)}`])} />
          {differs && <button type="button" className="button-quiet" onClick={() => change({ qualityProfileId: folder.qualityProfileId || d.qualityProfileId, metadataProfileId: folder.metadataProfileId || d.metadataProfileId, tagIds: folder.tagIds })}>Use Lidarr’s defaults for this folder</button>}
          <Select label="Quality profile" value={d.qualityProfileId} onChange={(v) => change({ qualityProfileId: Number(v) })} options={options.qualityProfiles.map((p) => [p.id, p.name])} />
          <Select label="Metadata profile" value={d.metadataProfileId} onChange={(v) => change({ metadataProfileId: Number(v) })} options={options.metadataProfiles.map((p) => [p.id, p.name])}
            hint={types && (types.length ? `When a whole artist is requested, this adds: ${types.join(', ')}.` : 'This profile adds nothing when a whole artist is requested.')} />
          <Select label="New releases by requested artists" value={d.monitorNewItems} onChange={(v) => change({ monitorNewItems: v as Defaults['monitorNewItems'] })}
            options={[['none', 'Do not add automatically'], ['new', 'Add new releases'], ['all', 'Add everything Lidarr finds later']]} hint="For album requests. Requesting a whole artist always adds new releases." />
          {options.tags.length > 0 && (
            <fieldset><legend className="text-sm font-medium">Tags for new artists</legend>
              <div className="divide-y divide-gray-700">{options.tags.map((t) => <Check key={t.id} label={t.label} checked={d.tagIds.includes(t.id)} onChange={(on) => change({ tagIds: on ? [...d.tagIds, t.id] : d.tagIds.filter((x) => x !== t.id) })} />)}</div>
            </fieldset>
          )}
          <div className="divide-y divide-gray-700">
            <Check label="Search for the music straight away" checked={d.searchOnAdd} onChange={(searchOnAdd) => change({ searchOnAdd })} />
            <Check label="Tag artists with who asked for them" hint="Creates tags such as “encorr-sam” in Lidarr." checked={d.tagRequester} onChange={(tagRequester) => change({ tagRequester })} />
          </div>
          <Problem error={save.error} />
          {save.isSuccess && <p role="status" className="text-green-300">Saved. New requests will use these settings.</p>}
          <button type="submit" className="button" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        </form>
      )}
    </>
  );
}

function LidarrSettings() {
  const q = useQuery({ queryKey: ['lidarr'], queryFn: () => api<LidarrState>('/settings/lidarr') });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      {!q.data.saved && <p className="text-gray-300">Connect Lidarr so requests can be downloaded.</p>}
      {q.data.problems.length > 0 && <Problem error={new Error(`${q.data.problems.join(' ')} Requests will wait until this is fixed.`)} />}
      <LidarrForm state={q.data} />
    </>
  );
}

const PAGES: Record<string, () => ReactNode> = { lidarr: LidarrSettings, notifications: NotificationSettings, youtube: YouTubeSettings, 'sign-in': SignInSettings, activity: ActivityLog };

export function SettingsPage({ user }: { user: User }) {
  useTitle('Server');
  const { section = '' } = useParams();
  const tabs = serverTabs(user).filter((t) => t.to.startsWith('/settings'));
  const Page = tabs.some((t) => t.to === `/settings/${section}`) && PAGES[section];
  if (!Page) return <Navigate to={tabs[0]!.to} replace />;
  return <Page />;
}
