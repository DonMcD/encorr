import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, UserPlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, ROLES, type LidarrChoice, type PeopleState, type Person, type RequestOptions, type Rules, type User } from '../api.ts';
import { Check, Field, LidarrFields, PageState, Problem, Select, Sheet } from '../ui.tsx';

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const AUTO = [['none', 'Nothing'], ['albums', 'Albums only'], ['all', 'Albums and whole artists']] as const;
const ROLE_HINTS = { user: 'Can search and request.', manager: 'Can also approve requests, without a limit.', admin: 'Can change everything, including people and settings.' };

const useChange = (done?: () => void) => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) => api(path, { method, ...(body ? { body } : {}) }),
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['people'] }), client.invalidateQueries({ queryKey: ['requests'] })]); done?.(); },
  });
};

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

function RuleFields({ value, onChange }: { value: Rules; onChange: (value: Rules) => void }) {
  return (
    <>
      <Select label="Approve automatically" value={value.autoApprove} onChange={(v) => onChange({ ...value, autoApprove: v as Rules['autoApprove'] })} options={AUTO} />
      <Check label="Limit the number of requests" checked={value.limitCount !== null} onChange={(on) => onChange({ ...value, limitCount: on ? 10 : null })} />
      {value.limitCount !== null && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="Requests" type="number" inputMode="numeric" min={0} max={1000} required value={Number.isNaN(value.limitCount) ? '' : value.limitCount} onChange={(e) => onChange({ ...value, limitCount: e.target.valueAsNumber })} />
          <Field label="Number of days" type="number" inputMode="numeric" min={1} max={365} required value={Number.isNaN(value.limitDays) ? '' : value.limitDays} onChange={(e) => onChange({ ...value, limitDays: e.target.valueAsNumber })} />
        </div>
      )}
    </>
  );
}

function InviteForm({ base }: { base: string | null }) {
  const client = useQueryClient();
  const [role, setRole] = useState<User['role']>('user');
  const send = useMutation({
    mutationFn: (note: string) => api<{ token: string }>('/invites', { method: 'POST', body: { role, note } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['people'] }),
  });
  if (send.data) return <SecretLink token={send.data.token} base={base} lasts="7 days" />;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(String(new FormData(e.currentTarget).get('note'))); }}>
      <Field label="Who is it for? (optional)" hint="Only you and other admins see this." name="note" maxLength={80} autoComplete="off" />
      <Select label="Role" value={role} onChange={(v) => setRole(v as User['role'])} options={[['user', ROLES.user], ['manager', ROLES.manager], ['admin', ROLES.admin]]} hint={ROLE_HINTS[role]} />
      <Problem error={send.error} />
      <button type="submit" className="button w-full" disabled={send.isPending}>Create link</button>
    </form>
  );
}

function PersonForm({ p, me, base, close }: { p: Person; me: User; base: string | null; close: () => void }) {
  const self = p.id === me.id;
  const [role, setRole] = useState(p.role);
  const [rules, setRules] = useState<Rules>({ autoApprove: p.autoApprove, limitCount: p.limitCount, limitDays: p.limitDays });
  const [chosen, setChosen] = useState<LidarrChoice>(p.options);
  const [deleting, setDeleting] = useState(false);
  const options = useQuery({ queryKey: ['request-options'], queryFn: () => api<RequestOptions>('/request-options') });
  const save = useChange(close);
  const change = useChange();
  const remove = useChange(close);
  const reset = useMutation({ mutationFn: () => api<{ token: string }>(`/people/${p.id}/reset`, { method: 'POST' }) });
  const path = `/people/${p.id}`;
  return (
    <div className="space-y-5">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ path, method: 'PATCH', body: { ...(self ? {} : { role }), ...rules, options: chosen } }); }}>
        {!self && <Select label="Role" value={role} onChange={(v) => setRole(v as User['role'])} options={[['user', ROLES.user], ['manager', ROLES.manager], ['admin', ROLES.admin]]} hint={ROLE_HINTS[role]} />}
        {role === 'user' && <RuleFields value={rules} onChange={setRules} />}
        {options.data && (
          <details className="rounded-lg border border-gray-600 px-4">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">Lidarr defaults for this person</summary>
            <div className="space-y-4 pb-4"><LidarrFields inherit options={options.data} value={chosen} onChange={setChosen} /></div>
          </details>
        )}
        <Problem error={save.error} />
        <button type="submit" className="button w-full" disabled={save.isPending}>Save</button>
      </form>
      {!self && (
        <section aria-label="Account" className="space-y-3 border-t border-gray-700 pt-5">
          {reset.data ? <SecretLink token={reset.data.token} base={base} lasts="24 hours" /> : (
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

function NewMemberForm({ rules: saved }: { rules: Rules }) {
  const [rules, setRules] = useState(saved);
  const save = useChange();
  return (
    <form className="panel space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ path: '/settings/new-member', method: 'PUT', body: rules }); }}>
      <div><h2 className="text-lg font-semibold">New members</h2><p className="text-sm text-gray-400">Everyone who joins starts with these. You can change them for each person.</p></div>
      <RuleFields value={rules} onChange={(r) => { save.reset(); setRules(r); }} />
      <Problem error={save.error} />
      {save.isSuccess && <p role="status" className="text-green-300">Saved.</p>}
      <button type="submit" className="button" disabled={save.isPending}>Save</button>
    </form>
  );
}

function summary(p: Person): string {
  if (p.role !== 'user') return 'Approved automatically, no limit';
  const auto = { none: 'Needs approval', albums: 'Albums approved automatically', all: 'Approved automatically' }[p.autoApprove];
  return `${auto}, ${p.limitCount === null ? 'no limit' : `${p.limitCount} every ${p.limitDays === 1 ? 'day' : `${p.limitDays} days`}`}`;
}

export function PeoplePage({ me }: { me: User }) {
  const q = useQuery({ queryKey: ['people'], queryFn: () => api<PeopleState>('/people') });
  const [open, setOpen] = useState<number | 'invite' | null>(null);
  const cancel = useChange();
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const { people, invites, newMember, publicUrl } = q.data;
  const person = people.find((p) => p.id === open);
  return (
    <div className="max-w-3xl space-y-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">People</h1>
        <button type="button" className="button" onClick={() => setOpen('invite')}><UserPlus size={18} aria-hidden />Invite someone</button>
      </header>
      <ul className="space-y-3">
        {people.map((p) => (
          <li key={p.id} className="panel flex items-center gap-4 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold wrap-anywhere">{p.name}{p.id === me.id && ' (you)'}
                <span className="ml-2 inline-block rounded-full bg-gray-700 px-2 py-0.5 text-xs font-medium">{ROLES[p.role]}</span>
                {p.disabled && <span className="ml-2 inline-block rounded-full bg-red-800 px-2 py-0.5 text-xs font-medium">Disabled</span>}
              </p>
              <p className="text-sm text-gray-300 wrap-anywhere">{p.email}</p>
              <p className="text-sm text-gray-400">{summary(p)} · {p.requests} request{p.requests === 1 ? '' : 's'} · {p.lastSeenAt ? `last seen ${day.format(p.lastSeenAt)}` : 'not signed in'}</p>
            </div>
            <button type="button" className="button-quiet shrink-0" onClick={() => setOpen(p.id)} aria-label={`Edit ${p.name}`}>Edit</button>
          </li>
        ))}
      </ul>
      {invites.length > 0 && (
        <section className="panel">
          <h2 className="mb-2 text-lg font-semibold">Unused invites</h2>
          <Problem error={cancel.error} />
          <ul className="divide-y divide-gray-700">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{i.note || 'No name given'}</p><p className="text-sm text-gray-400">{ROLES[i.role]} · works until {day.format(i.expiresAt)}</p></div>
                <button type="button" className="button-quiet shrink-0" disabled={cancel.isPending} onClick={() => cancel.mutate({ path: `/invites/${i.id}`, method: 'DELETE' })} aria-label={`Cancel invite ${i.note}`}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <NewMemberForm rules={newMember} />
      {open === 'invite' && <Sheet label="People" title="Invite someone" onClose={() => setOpen(null)}>{() => <InviteForm base={publicUrl} />}</Sheet>}
      {person && <Sheet label={ROLES[person.role]} title={person.name} detail={person.email} onClose={() => setOpen(null)}>{(close) => <PersonForm p={person} me={me} base={publicUrl} close={close} />}</Sheet>}
    </div>
  );
}
