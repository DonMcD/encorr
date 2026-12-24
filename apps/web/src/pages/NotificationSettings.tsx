import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Channel, type Event, type NotificationState } from '../api.ts';
import { Check, Field, PageState, Problem } from '../ui.tsx';

const EVENTS: [Event, string][] = [['pending', 'A request is waiting for approval'], ['approved', 'A request is approved'], ['declined', 'A request is declined'], ['available', 'Music is ready'], ['problem', 'A request needs attention']];
const ABOUT: Record<Channel, { title: string; intro: string; label: string; placeholder: string }> = {
  discord: { title: 'Discord', intro: 'In Discord, open the channel’s settings, then Integrations → Webhooks, and copy the webhook URL.', label: 'Webhook URL', placeholder: 'https://discord.com/api/webhooks/…' },
  webhook: { title: 'Other service', intro: 'Encorr sends each event as JSON to this address.', label: 'Address', placeholder: 'https://…' },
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
    <form className="panel space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate({ method: 'PUT', done: 'Saved.' }); }}>
      <div><h2 className="text-lg font-semibold">{about.title} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ${state.on ? 'bg-green-700' : 'bg-gray-700'}`}>{state.on ? 'On' : 'Off'}</span></h2><p className="text-sm text-gray-400">{about.intro}</p></div>
      <Field label={about.label} type="url" value={url} onChange={(e) => { run.reset(); setUrl(e.target.value); }} autoComplete="off" required={!state.on} placeholder={state.on ? 'Saved. Leave empty to keep it.' : about.placeholder} />
      <fieldset><legend className="text-sm font-medium">Tell me when</legend>
        {EVENTS.map(([event, label]) => <Check key={event} label={label} checked={events.includes(event)} onChange={(on) => { run.reset(); setEvents(on ? [...events, event] : events.filter((x) => x !== event)); }} />)}
      </fieldset>
      <Problem error={run.error} />
      {run.isSuccess && <p role="status" className="text-green-300">{run.variables.done}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="button" disabled={run.isPending}>Save</button>
        <button type="button" className="button-quiet" disabled={run.isPending || (!url && !state.on)} onClick={() => run.mutate({ method: 'POST', path: '/test', done: 'Test sent.' })}>Send a test</button>
        {state.on && <button type="button" className="button-quiet" disabled={run.isPending} onClick={() => run.mutate({ method: 'DELETE', done: 'Turned off.' })}>Turn off</button>}
      </div>
    </form>
  );
}

export function NotificationSettings() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<NotificationState>('/settings/notifications') });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  return <><ChannelForm channel="discord" state={q.data.discord} /><ChannelForm channel="webhook" state={q.data.webhook} /></>;
}
