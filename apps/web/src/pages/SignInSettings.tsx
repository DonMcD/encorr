import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { api, type OidcSettings, type PeopleState, type SignInState } from '../api.ts';
import { Check, Field, PageState, Problem, Select, Service } from '../ui.tsx';
import { useOutside } from './SignInPages.tsx';

const useSave = (path: string) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ method, body }: { method: 'PUT' | 'DELETE'; body?: unknown }) => api(`/settings/sign-in/${path}`, { method, ...(body ? { body } : {}) }),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ['sign-in'] }), client.invalidateQueries({ queryKey: ['status'] })]),
  });
};

function PlexForm({ state }: { state: SignInState['plex'] }) {
  const servers = useQuery<{ id: string; name: string }[]>({ queryKey: ['plex-servers'], queryFn: () => [], enabled: false }).data;
  const choices = servers ?? (state ? [{ id: state.serverId, name: state.serverName }] : []);
  const [serverId, setServerId] = useState(state?.serverId ?? servers?.[0]?.id ?? '');
  const [allowNew, setAllowNew] = useState(state?.allowNew ?? true);
  const go = useOutside();
  const save = useSave('plex');
  const chosen = choices.find((s) => s.id === serverId);
  return (
    <Service title="Plex" on={!!state} open={!!servers} intro="For people who can use your Plex server."><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ method: 'PUT', body: { serverId, serverName: chosen!.name, allowNew } }); }}>
      <p className="text-sm text-gray-300">Only people who can use your server can sign in this way. Encorr does not keep anyone’s Plex sign-in.</p>
      {choices.length > 0 && <>
        <Select label="Your server" value={serverId} onChange={setServerId} options={choices.map((s) => [s.id, s.name])} />
        <Check label="Let new people in" hint="Anyone who can use this server gets an account the first time. Otherwise they need an invite." checked={allowNew} onChange={setAllowNew} />
      </>}
      <Problem error={go.error ?? save.error} />
      {save.isSuccess && <p role="status" className="text-green-300">{save.variables.method === 'PUT' ? 'Saved.' : 'Turned off.'}</p>}
      <div className="flex flex-wrap gap-3">
        {choices.length > 0 && <button type="submit" className="button" disabled={save.isPending || !chosen}>Save</button>}
        <button type="button" className={choices.length ? 'button-quiet' : 'button'} disabled={go.isPending || go.isSuccess} onClick={() => go.mutate({ provider: 'plex', body: { for: 'setup' } })}>{choices.length ? 'Choose another server' : 'Find my Plex server'}</button>
        {state && <button type="button" className="button-quiet" disabled={save.isPending} onClick={() => save.mutate({ method: 'DELETE' })}>Turn off</button>}
      </div>
    </form></Service>
  );
}

const EMPTY: OidcSettings = { name: '', issuer: '', clientId: '', allowNew: false, groupsClaim: 'groups', groups: [] };

function OidcForm({ state, people }: { state: OidcSettings | null; people: PeopleState }) {
  const [s, setS] = useState(state ?? EMPTY);
  const [secret, setSecret] = useState('');
  const save = useSave('oidc');
  const change = (c: Partial<OidcSettings>) => { save.reset(); setS({ ...s, ...c }); };
  const fallback = people.groups.find((g) => g.id === people.defaultGroup)?.name;
  return (
    <Service title="Single sign-on" on={!!state} intro="For Authentik, Authelia, Keycloak, Google and other OpenID Connect services."><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ method: 'PUT', body: { settings: s, ...(secret ? { secret } : {}) } }, { onSuccess: () => setSecret('') }); }}>
      <Field label="Redirect address" hint="Add this to your sign-in service. If people open Encorr at more than one address, add one for each." value={`${location.origin}/signed-in`} readOnly onFocus={(e) => e.target.select()} />
      <Field label="Name on the button" value={s.name} onChange={(e) => change({ name: e.target.value })} maxLength={40} placeholder="Authentik" autoComplete="off" required />
      <Field label="Issuer address" hint="In Authentik, copy “OpenID Configuration Issuer” from the provider’s page." type="url" value={s.issuer} onChange={(e) => change({ issuer: e.target.value })} placeholder="https://auth.example.com/application/o/encorr/" autoComplete="off" required />
      <Field label="Client ID" value={s.clientId} onChange={(e) => change({ clientId: e.target.value })} autoComplete="off" required />
      <Field label="Client secret" type="password" value={secret} onChange={(e) => { save.reset(); setSecret(e.target.value); }} autoComplete="off" required={s.issuer !== state?.issuer} placeholder={state && s.issuer === state.issuer ? 'Saved. Leave empty to keep it.' : ''} />
      <Check label="Let new people in" hint="Anyone your service lets through gets an account. Leave this off for open services such as Google, so people need an invite." checked={s.allowNew} onChange={(allowNew) => change({ allowNew })} />
      <details className="fold" open={s.groups.length > 0}>
        <summary>Match groups</summary>
        <div className="space-y-4 pb-4">
          <p className="text-sm text-gray-300">Puts people in an Encorr group each time they sign in. The first match counts, and everyone else goes in {fallback}. This only covers people who joined this way without an invite.</p>
          {s.groups.map((g, i) => (
            <div key={i} className="flex items-end gap-3">
              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                <Field label="Group in your service" value={g.theirs} onChange={(e) => change({ groups: s.groups.with(i, { ...g, theirs: e.target.value }) })} autoComplete="off" required />
                <Select label="Group in Encorr" value={g.ours} onChange={(v) => change({ groups: s.groups.with(i, { ...g, ours: Number(v) }) })} options={people.groups.map((x) => [x.id, x.name])} />
              </div>
              <button type="button" className="button-quiet size-11 shrink-0 px-0" onClick={() => change({ groups: s.groups.toSpliced(i, 1) })} aria-label={`Remove ${g.theirs || 'this group'}`}><X size={18} aria-hidden /></button>
            </div>
          ))}
          <button type="button" className="button-quiet" onClick={() => change({ groups: [...s.groups, { theirs: '', ours: people.defaultGroup }] })}><Plus size={18} aria-hidden />Add a group</button>
          {s.groups.length > 0 && <Field label="Claim that lists the groups" value={s.groupsClaim} onChange={(e) => change({ groupsClaim: e.target.value })} autoComplete="off" required />}
        </div>
      </details>
      <Problem error={save.error} />
      {save.isSuccess && <p role="status" className="text-green-300">{save.variables.method === 'PUT' ? 'Saved. Encorr could read your service’s settings.' : 'Turned off.'}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="button" disabled={save.isPending}>{save.isPending ? 'Checking…' : 'Save'}</button>
        {state && <button type="button" className="button-quiet" disabled={save.isPending} onClick={() => save.mutate({ method: 'DELETE' })}>Turn off</button>}
      </div>
    </form></Service>
  );
}

export function SignInSettings() {
  const q = useQuery({ queryKey: ['sign-in'], queryFn: () => api<SignInState>('/settings/sign-in') });
  const people = useQuery({ queryKey: ['people'], queryFn: () => api<PeopleState>('/people') });
  if (!q.data || !people.data) return <PageState error={q.error ?? people.error} retry={() => { void q.refetch(); void people.refetch(); }} />;
  return <><p className="text-gray-300">People can always sign in with an email and password. These add other ways.</p><PlexForm state={q.data.plex} /><OidcForm state={q.data.oidc} people={people.data} /></>;
}
