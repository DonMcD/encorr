import type { Limit, Permission } from './api.ts';
import { Check, Field } from './ui.tsx';

export const SECTIONS: { title: string; items: [Permission, string, string?][] }[] = [
  { title: 'Requesting', items: [
    ['request.albums', 'Request albums'], ['request.artists', 'Request whole artists'], ['request.options', 'Choose Lidarr options', 'Quality, metadata profile and folder, when requesting.'],
  ] },
  { title: 'Without approval', items: [['auto.albums', 'Their albums are added straight away'], ['auto.artists', 'Their artists are added straight away']] },
  { title: 'Other people’s requests', items: [['requests.view', 'See everyone’s requests'], ['requests.manage', 'Approve, decline and fix requests', 'Includes seeing everyone’s requests.']] },
  { title: 'Running Encorr', items: [
    ['people.invite', 'Invite people', 'Only into groups with no more access than they have.'], ['people.manage', 'Manage people', 'Only people with no more access than they have. Includes inviting.'],
    ['settings.manage', 'Change Lidarr and notification settings'], ['activity.view', 'See the activity log'],
  ] },
];

export const limitText = (l: Limit | null) => (l ? `${l.count} every ${l.days === 1 ? 'day' : `${l.days} days`}` : 'no limit');

export function LimitFields({ value, onChange }: { value: Limit; onChange: (value: Limit) => void }) {
  const shown = (n: number) => (Number.isNaN(n) ? '' : n);
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label="Requests" type="number" inputMode="numeric" min={0} max={1000} required value={shown(value.count)} onChange={(e) => onChange({ ...value, count: e.target.valueAsNumber })} />
      <Field label="Number of days" type="number" inputMode="numeric" min={1} max={365} required value={shown(value.days)} onChange={(e) => onChange({ ...value, days: e.target.valueAsNumber })} />
    </div>
  );
}

export function PermissionChecks({ value, onChange }: { value: Permission[]; onChange: (value: Permission[]) => void }) {
  return SECTIONS.map(({ title, items }) => (
    <fieldset key={title}><legend className="mb-1 text-sm text-gray-400">{title}</legend><div className="divide-y divide-gray-700">
      {items.map(([p, label, hint]) => <Check key={p} label={label} {...(hint ? { hint } : {})} checked={value.includes(p)} onChange={(on) => onChange(on ? [...value, p] : value.filter((x) => x !== p))} />)}</div>
    </fieldset>
  ));
}
