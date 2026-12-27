import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, UserPlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { NavLink, useParams } from 'react-router';
import { api, can, type GroupDetails, type GroupInfo, type Limit, type LidarrChoice, type PeopleState, type Permission, type Person, type PersonLimit, type RequestOptions, type User } from '../api.ts';
import { LimitFields, limitText, PermissionChecks, SECTIONS } from '../permissions.tsx';
import { BackToAccount, Check, Field, LidarrFields, PageState, Problem, Select, Sheet, useTitle } from '../ui.tsx';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const START: Limit = { count: 10, days: 7 };

const useChange = (done?: () => void) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) => api(path, { method, ...(body ? { body } : {}) }),
    onSuccess: async () => { await Promise.all(['people', 'requests', 'status', 'my-requests'].map((k) => client.invalidateQueries({ queryKey: [k] }))); done?.(); },
  });
};
const useLidarr = (enabled = true) => useQuery({ queryKey: ['request-options'], queryFn: () => api<RequestOptions>('/request-options'), enabled });

/** A link that is only shown now, because Encorr does not keep a copy. */
function SecretLink({ token, base, lasts }: { token: string; base: string | null; lasts: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    input.current!.select();
    // The clipboard is only available on HTTPS. The text stays selected, so it can still be copied by hand.
    try { await navigator.clipboard.writeText(input.current!.value); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">Link to send
        <input ref={input} readOnly className="field mt-1.5" value={`${base ?? location.origin}/join#${token}`} onFocus={(e) => e.target.select()} />
      </label>
      <p className="text-sm text-gray-300">Copy it now, because it will not be shown again. It works once and lasts {lasts}. Anyone who has it can use it.</p>
      <button type="button" className="button w-full" onClick={copy}><Copy size={18} aria-hidden />{copied ? 'Copied' : 'Copy link'}</button>
    </div>
  );
}

function InviteForm({ state }: { state: PeopleState }) {
  const client = useQueryClient();
  const groups = state.groups.filter((g) => g.usable);
  const [groupId, setGroupId] = useState(groups.find((g) => g.id === state.defaultGroup)?.id ?? 0);
  const send = useMutation({
    mutationFn: (note: string) => api<{ token: string }>('/invites', { method: 'POST', body: { groupId, note } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['people'] }),
  });
  if (send.data) return <SecretLink token={send.data.token} base={state.publicUrl} lasts="7 days" />;
  if (!groups.length) return <p className="text-gray-300">There is no group you can invite people into. Ask an admin for help.</p>;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(String(new FormData(e.currentTarget).get('note'))); }}>
      <Field label="Who is it for? (optional)" hint="Only people who manage Encorr see this." name="note" maxLength={80} autoComplete="off" />
      <Select label="Group" value={groupId} onChange={(v) => setGroupId(Number(v))} options={groups.map((g) => [g.id, g.name])} />
      <Problem error={send.error} />
      <button type="submit" className="button w-full" disabled={send.isPending}>Create link</button>
    </form>
  );
}

function PersonForm({ p, me, state, close }: { p: Person; me: User; state: PeopleState; close: () => void }) {
  const self = p.id === me.id;
  const [groupId, setGroupId] = useState(p.groupId);
  const [exceptions, setExceptions] = useState(p.exceptions);
  const [limit, setLimit] = useState<PersonLimit>(p.limit);
  const [chosen, setChosen] = useState<LidarrChoice>(p.options);
  const [deleting, setDeleting] = useState(false);
  const options = useLidarr();
  const save = useChange(close);
  const change = useChange();
  const remove = useChange(close);
  const reset = useMutation({ mutationFn: () => api<{ token: string }>(`/people/${p.id}/reset`, { method: 'POST' }) });
  const path = `/people/${p.id}`;
  const group = state.groups.find((g) => g.id === groupId)!;
  const set = (permission: Permission, v: string) => {
    const next = { ...exceptions };
    if (v === 'group') delete next[permission]; else next[permission] = v === 'yes';
    setExceptions(next);
  };
  const count = Object.keys(exceptions).length;
  return (
    <div className="space-y-5">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ path, method: 'PATCH', body: self ? { options: chosen } : { groupId, exceptions, limit, options: chosen } }); }}>
        {!self && <Select label="Group" value={groupId} onChange={(v) => setGroupId(Number(v))} options={state.groups.filter((g) => g.usable || g.id === p.groupId).map((g) => [g.id, g.name])} {...(group.admin ? { hint: 'Admins can do everything.' } : {})} />}
        {!self && !group.admin && <>
          <details className="rounded-lg border border-gray-600 px-4">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">Permissions{count > 0 && <span className="ml-2 rounded-full bg-brand text-ink px-2 py-0.5 text-xs">{count} changed</span>}</summary>
            <div className="space-y-4 pb-4">
              <p className="text-sm text-gray-300">What you choose here wins over the group.</p>
              {SECTIONS.map(({ title, items }) => (
                <fieldset key={title} className="space-y-3"><legend className="mb-2 text-sm font-medium text-brand-light">{title}</legend>
                  {items.map(([permission, label]) => {
                    const from = group.permissions.includes(permission);
                    // Someone who does not have a permission cannot hand it out.
                    const mayGive = can(me, permission);
                    return <Select key={permission} label={label} value={exceptions[permission] === undefined ? 'group' : exceptions[permission] ? 'yes' : 'no'} onChange={(v) => set(permission, v)}
                      options={[['group', `From group: ${from ? 'allowed' : 'not allowed'}`], ...(mayGive ? [['yes', 'Allow'] as const] : []), ['no', 'Don’t allow']]} />;
                  })}
                </fieldset>
              ))}
            </div>
          </details>
          <Select label="Request limit" value={limit.mode} onChange={(v) => setLimit(v === 'own' ? { mode: 'own', ...START } : { mode: v as 'group' | 'none' })}
            options={[['group', `From group: ${limitText(group.limit)}`], ['none', 'No limit'], ['own', 'Their own limit']]} />
          {limit.mode === 'own' && <LimitFields value={limit} onChange={(l) => setLimit({ mode: 'own', ...l })} />}
        </>}
        {options.data && (
          <details className="rounded-lg border border-gray-600 px-4">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">Lidarr defaults</summary>
            <div className="space-y-4 pb-4"><LidarrFields inherit={{ label: 'From group', from: group.options }} options={options.data} value={chosen} onChange={setChosen} /></div>
          </details>
        )}
        <Problem error={save.error} />
        <button type="submit" className="button w-full" disabled={save.isPending}>Save</button>
      </form>
      {!self && (
        <section aria-label="Account" className="space-y-3 border-t border-gray-700 pt-5">
          {reset.data ? <SecretLink token={reset.data.token} base={state.publicUrl} lasts="24 hours" /> : (
            <div className="flex flex-wrap gap-3">
              {!p.disabled && <button type="button" className="button-quiet" onClick={() => reset.mutate()} disabled={reset.isPending}>Password reset link</button>}
              <button type="button" className="button-quiet" onClick={() => change.mutate({ path, method: 'PATCH', body: { disabled: !p.disabled } })} disabled={change.isPending}>{p.disabled ? 'Enable account' : 'Disable account'}</button>
              {!deleting && <button type="button" className="button-quiet" onClick={() => setDeleting(true)}>Delete account</button>}
            </div>
          )}
          {deleting && (
            <div className="space-y-3 rounded-lg border border-red-500/50 bg-red-950/50 p-4">
              <p>Delete {p.name}’s account? Their waiting requests go too. This cannot be undone.</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="button bg-red-700 hover:bg-red-600" onClick={() => remove.mutate({ path, method: 'DELETE' })} disabled={remove.isPending}>Yes, delete it</button>
                <button type="button" className="button-quiet" onClick={() => setDeleting(false)}>Keep it</button>
              </div>
            </div>
          )}
          <Problem error={reset.error ?? change.error ?? remove.error} />
        </section>
      )}
    </div>
  );
}

function GroupForm({ g, close }: { g: GroupInfo | null; close: () => void }) {
  const [value, setValue] = useState<GroupDetails>(g ? { name: g.name, permissions: g.permissions, limit: g.limit, options: g.options } : { name: '', permissions: ['request.albums', 'request.artists'], limit: null, options: {} });
  const change = (c: Partial<GroupDetails>) => setValue({ ...value, ...c });
  const options = useLidarr();
  const save = useChange(close);
  const remove = useChange(close);
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(g ? { path: `/groups/${g.id}`, method: 'PUT', body: value } : { path: '/groups', method: 'POST', body: value }); }}>
      <Field label="Name" value={value.name} onChange={(e) => change({ name: e.target.value })} maxLength={40} autoComplete="off" required />
      <PermissionChecks value={value.permissions} onChange={(permissions) => change({ permissions })} />
      <fieldset><legend className="text-sm font-medium text-brand-light">Limit</legend>
        <Check label="Limit the number of requests" checked={!!value.limit} onChange={(on) => change({ limit: on ? START : null })} />
        {value.limit && <LimitFields value={value.limit} onChange={(limit) => change({ limit })} />}
      </fieldset>
      {options.data && (
        <details className="rounded-lg border border-gray-600 px-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Lidarr defaults</summary>
          <div className="space-y-4 pb-4"><LidarrFields inherit={{ label: 'Same as everyone' }} options={options.data} value={value.options} onChange={(o) => change({ options: o })} /></div>
        </details>
      )}
      <Problem error={save.error ?? remove.error} />
      <button type="submit" className="button w-full" disabled={save.isPending}>{g ? 'Save' : 'Add group'}</button>
      {g && <button type="button" className="button-quiet w-full" disabled={remove.isPending} onClick={() => remove.mutate({ path: `/groups/${g.id}`, method: 'DELETE' })}>Delete group</button>}
    </form>
  );
}

function GroupList({ state, me }: { state: PeopleState; me: User }) {
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const change = useChange();
  const group = state.groups.find((g) => g.id === open);
  const total = SECTIONS.flatMap((s) => s.items).length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-md text-gray-300">A group decides what its people can do. You can still change single permissions for one person.</p>
        {me.admin && <button type="button" className="button" onClick={() => setOpen('new')}><Plus size={18} aria-hidden />Add a group</button>}
      </div>
      <ul className="space-y-3">
        {state.groups.map((g) => (
          <li key={g.id} className="panel flex items-center gap-4 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold wrap-anywhere">{g.name}</p>
              <p className="text-sm text-gray-400">{g.people} {g.people === 1 ? 'person' : 'people'} · {g.admin ? 'can do everything' : `${g.permissions.length} of ${total} permissions · ${limitText(g.limit)}`}</p>
            </div>
            {me.admin && !g.admin && <button type="button" className="button-quiet shrink-0" onClick={() => setOpen(g.id)} aria-label={`Edit ${g.name}`}>Edit</button>}
          </li>
        ))}
      </ul>
      {me.admin && <div className="panel space-y-3"><Select label="Group for new people" hint="For people who join with Plex or single sign-on without an invite. It is also the first choice for invites." value={state.defaultGroup} onChange={(v) => change.mutate({ path: '/settings/default-group', method: 'PUT', body: { id: Number(v) } })} options={state.groups.filter((g) => !g.admin).map((g) => [g.id, g.name])} /><Problem error={change.error} /></div>}
      {(open === 'new' || group) && <Sheet label="Groups" title={group?.name ?? 'Add a group'} onClose={() => setOpen(null)}>{(close) => <GroupForm g={group ?? null} close={close} />}</Sheet>}
    </>
  );
}

function PeopleList({ state, me, setOpen }: { state: PeopleState; me: User; setOpen: (open: number) => void }) {
  const cancel = useChange();
  const manage = can(me, 'people.manage');
  const summary = (p: Person) => [
    Object.keys(p.exceptions).length && !p.admin ? 'own permissions' : '', p.limit.mode === 'own' ? limitText(p.limit) : p.limit.mode === 'none' && !p.admin ? 'no limit' : '',
    `${p.requests} request${p.requests === 1 ? '' : 's'}`, p.lastSeenAt ? `last seen ${day.format(p.lastSeenAt)}` : 'not signed in',
  ].filter(Boolean).join(' · ');
  // The same rule as on the server: nobody edits someone with more access.
  const editable = (p: Person) => me.admin || (p.id !== me.id && !p.admin && p.permissions.every((x) => can(me, x)));
  return (
    <>
      {manage && (
        <ul className="space-y-3">
          {state.people.map((p) => (
            <li key={p.id} className="panel flex items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold wrap-anywhere">{p.name}{p.id === me.id && ' (you)'}
                  <span className="ml-2 inline-block rounded-full bg-gray-700 px-2 py-0.5 text-xs font-medium">{p.group}</span>
                  {p.disabled && <span className="ml-2 inline-block rounded-full bg-red-800 px-2 py-0.5 text-xs font-medium">Disabled</span>}
                </p>
                <p className="text-sm text-gray-300 wrap-anywhere">{p.email}</p>
                <p className="text-sm text-gray-400">{summary(p)}</p>
              </div>
              {editable(p) && <button type="button" className="button-quiet shrink-0" onClick={() => setOpen(p.id)} aria-label={`Edit ${p.name}`}>Edit</button>}
            </li>
          ))}
        </ul>
      )}
      {state.invites.length > 0 ? (
        <section className="panel">
          <h2 className="mb-2 text-lg font-semibold">Unused invites</h2>
          <Problem error={cancel.error} />
          <ul className="divide-y divide-gray-700">
            {state.invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{i.note || 'No name given'}</p><p className="text-sm text-gray-400">{i.group} · works until {day.format(i.expiresAt)}</p></div>
                <button type="button" className="button-quiet shrink-0" disabled={cancel.isPending} onClick={() => cancel.mutate({ path: `/invites/${i.id}`, method: 'DELETE' })} aria-label={`Cancel invite ${i.note}`}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      ) : !manage && <p className="text-gray-300">You have no unused invites.</p>}
    </>
  );
}

export function PeoplePage({ me }: { me: User }) {
  useTitle('People');
  const { section } = useParams();
  const q = useQuery({ queryKey: ['people'], queryFn: () => api<PeopleState>('/people') });
  const [open, setOpen] = useState<number | 'invite' | null>(null);
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const person = q.data.people.find((p) => p.id === open);
  return (
    <div className="max-w-3xl space-y-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div><BackToAccount /><h1 className="text-3xl font-bold">People</h1></div>
        <button type="button" className="button" onClick={() => setOpen('invite')}><UserPlus size={18} aria-hidden />Invite someone</button>
      </header>
      {can(me, 'people.manage') && (
        <nav aria-label="People" className="flex border-b border-gray-700">
          {[['/people', 'People'], ['/people/groups', 'Groups']].map(([to, label]) => <NavLink key={to} to={to!} end className={({ isActive }) => `flex min-h-11 items-center border-b-2 px-4 font-medium ${isActive ? 'border-brand text-white' : 'border-transparent text-gray-300 hover:text-white'}`}>{label}</NavLink>)}
        </nav>
      )}
      {section === 'groups' && can(me, 'people.manage') ? <GroupList state={q.data} me={me} /> : <PeopleList state={q.data} me={me} setOpen={setOpen} />}
      {open === 'invite' && <Sheet label="People" title="Invite someone" onClose={() => setOpen(null)}>{() => <InviteForm state={q.data} />}</Sheet>}
      {person && <Sheet label={person.group} title={person.name} detail={person.email} onClose={() => setOpen(null)}>{(close) => <PersonForm p={person} me={me} state={q.data} close={close} />}</Sheet>}
    </div>
  );
}
