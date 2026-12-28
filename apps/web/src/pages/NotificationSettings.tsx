import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Channel, type Event, type NotificationState } from '../api.ts';
import { Check, Field, PageState, Problem, Service } from '../ui.tsx';

const EVENTS: [Event, string][] = [['pending', 'A request is waiting for approval'], ['approved', 'A request is approved'], ['declined', 'A request is declined'], ['available', 'Music is ready'], ['problem', 'A request needs attention']];
const ABOUT: Record<Channel, { title: string; intro: string; help: string; label: string; placeholder: string }> = {
  discord: { title: 'Discord', intro: 'Messages in a channel you choose.', help: 'In Discord, open the channel’s settings, then Integrations → Webhooks, and copy the webhook URL.', label: 'Webhook URL', placeholder: 'https://discord.com/api/webhooks/…' },
  webhook: { title: 'Other service', intro: 'For automation tools that accept a webhook.', help: 'Encorr sends each event as JSON to this address.', label: 'Address', placeholder: 'https://…' },
};

function ChannelForm({ channel, state }: { channel: Channel; state: NotificationState[Channel] }) {
  const client = useQueryClient();
  const about = ABOUT[channel];
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState(state.events);
  const run = useMutation({
    mutationFn: ({ method, path = '' }: { method: string; path?: string; done: string }) => api(`/settings/notifications/${channel}${path}`, { method, ...(method === 'DELETE' ? {} : { body: { ...(url ? { url } : {}), events } }) }),
    onSuccess: async (_r, { path }) => { if (!path) { setUrl(''); await client.invalidateQueries({ queryKey: ['notifications'] }); } },
  });
  return (
    <Service title={about.title} on={state.on} intro={about.intro}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate({ method: 'PUT', done: 'Saved.' }); }}>
      <Field label={about.label} hint={about.help} type="url" value={url} onChange={(e) => { run.reset(); setUrl(e.target.value); }} autoComplete="off" required={!state.on} placeholder={state.on ? 'Saved. Leave empty to keep it.' : about.placeholder} />
      <fieldset><legend className="mb-1 text-sm font-medium">Tell me when</legend><div className="divide-y divide-gray-700">
        {EVENTS.map(([event, label]) => <Check key={event} label={label} checked={events.includes(event)} onChange={(on) => { run.reset(); setEvents(on ? [...events, event] : events.filter((x) => x !== event)); }} />)}</div>
      </fieldset>
      <Problem error={run.error} />
      {run.isSuccess && <p role="status" className="text-green-300">{run.variables.done}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="button" disabled={run.isPending}>Save</button>
        <button type="button" className="button-quiet" disabled={run.isPending || (!url && !state.on)} onClick={() => run.mutate({ method: 'POST', path: '/test', done: 'Test sent.' })}>Send a test</button>
        {state.on && <button type="button" className="button-quiet" disabled={run.isPending} onClick={() => run.mutate({ method: 'DELETE', done: 'Turned off.' })}>Turn off</button>}
      </div>
    </form></Service>
  );
}

export function NotificationSettings() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<NotificationState>('/settings/notifications') });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  return <><ChannelForm channel="discord" state={q.data.discord} /><ChannelForm channel="webhook" state={q.data.webhook} /></>;
}
