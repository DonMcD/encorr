import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Navigate, NavLink, useParams } from 'react-router';
import { api, can, type Defaults, type LidarrOptions, type LidarrState, type User } from '../api.ts';
import { BackToAccount, Check, Field, PageState, Problem, Select, useTitle } from '../ui.tsx';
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
              <div className="flex flex-wrap gap-x-6">{options.tags.map((t) => <Check key={t.id} label={t.label} checked={d.tagIds.includes(t.id)} onChange={(on) => change({ tagIds: on ? [...d.tagIds, t.id] : d.tagIds.filter((x) => x !== t.id) })} />)}</div>
            </fieldset>
          )}
          <div>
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

const manages = (u: User) => can(u, 'settings.manage');
const SECTIONS = [
  { id: 'lidarr', label: 'Lidarr', show: manages, Page: LidarrSettings }, { id: 'notifications', label: 'Notifications', show: manages, Page: NotificationSettings },
  { id: 'youtube', label: 'YouTube', show: manages, Page: YouTubeSettings },
  { id: 'sign-in', label: 'Sign-in', show: (u: User) => u.admin, Page: SignInSettings }, { id: 'activity', label: 'Activity', show: (u: User) => can(u, 'activity.view'), Page: ActivityLog },
];

export function SettingsPage({ user }: { user: User }) {
  useTitle('Settings');
  const { section } = useParams();
  const sections = SECTIONS.filter((s) => s.show(user));
  const current = sections.find((s) => s.id === section);
  if (!current) return <Navigate to={`/settings/${sections[0]!.id}`} replace />;
  return (
    <div className="max-w-2xl space-y-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <div><BackToAccount /><h1 className="text-3xl font-bold">Settings</h1></div>
      <nav aria-label="Settings" className="flex overflow-x-auto border-b border-gray-700">
        {sections.map(({ id, label }) => <NavLink key={id} to={`/settings/${id}`} className={({ isActive }) => `flex min-h-11 shrink-0 items-center border-b-2 px-2.5 font-medium sm:px-4 ${isActive ? 'border-brand text-white' : 'border-transparent text-gray-300 hover:text-white'}`}>{label}</NavLink>)}
      </nav>
      <current.Page />
    </div>
  );
}
