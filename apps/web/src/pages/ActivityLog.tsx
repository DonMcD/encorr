import { useInfiniteQuery } from '@tanstack/react-query';
import { api, type Activity } from '../api.ts';
import { PageState } from '../ui.tsx';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function sentence({ action, detail: d }: Activity): string {
  const service = d.provider === 'plex' ? 'Plex' : 'single sign-on';
  switch (action) {
    case 'setup': return 'set up Encorr';
    case 'login': return d.provider ? `signed in with ${service}` : 'signed in';
    case 'login_failed': return 'failed to sign in';
    case 'password_changed': return 'changed their password';
    case 'password_reset': return 'used a password reset link';
    case 'joined': return d.provider ? `joined with ${service}` : 'joined with an invite';
    case 'invited': return `created an invite${d.note ? ` for ${d.note}` : ''}${d.group ? ` (${d.group})` : ''}`;
    case 'invite_cancelled': return 'cancelled an invite';
    case 'reset_link': return `created a password reset link for ${d.name}`;
    case 'person_changed': return d.disabled === true ? `disabled ${d.name}’s account` : d.disabled === false ? `enabled ${d.name}’s account` : `changed ${d.name}’s settings${d.group ? `, and moved them to ${d.group}` : ''}`;
    case 'person_deleted': return `deleted ${d.name}’s account`;
    case 'group_added': return `added the group ${d.name}`;
    case 'group_changed': return `changed the group ${d.name}`;
    case 'group_deleted': return `deleted the group ${d.name}`;
    case 'default_group': return `chose ${d.name} as the group for new people`;
    case 'account_connected': return `connected ${service} to their account`;
    case 'account_disconnected': return `disconnected ${service} from their account`;
    case 'sign_in_settings': return `changed the ${d.provider === 'plex' ? 'Plex' : 'single sign-on'} settings`;
    case 'sign_in_off': return `turned off ${service}`;
    case 'new_member_settings': return 'changed the settings for new members';
    case 'lidarr_settings': return 'changed the Lidarr settings';
    case 'notification_settings': return `changed ${d.channel === 'discord' ? 'Discord' : 'webhook'} notifications`;
    case 'notifications_off': return `turned off ${d.channel === 'discord' ? 'Discord' : 'webhook'} notifications`;
    case 'youtube_settings': return 'changed the YouTube key';
    case 'youtube_off': return 'turned off YouTube playlists';
    case 'request': return `requested ${d.title ?? 'music'}`;
    case 'request_approved': return `approved ${d.title}`;
    case 'request_declined': return `declined ${d.title}`;
    case 'request_removed': return `removed the request for ${d.title ?? 'music'}`;
    default: return action.replaceAll('_', ' ');
  }
}

export function ActivityLog() {
  const q = useInfiniteQuery({
    queryKey: ['activity'], initialPageParam: '', getNextPageParam: (last: { activity: Activity[]; next: number | null }) => (last.next ? `&before=${last.next}` : undefined),
    queryFn: ({ pageParam }) => api<{ activity: Activity[]; next: number | null }>(`/activity?limit=50${pageParam}`),
  });
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  return (
    <section className="panel">
      <h2 className="text-lg font-semibold">Activity</h2>
      <p className="mb-2 text-sm text-gray-400">Kept for 180 days.</p>
      <ul className="divide-y divide-gray-700">
        {q.data.pages.flatMap((p) => p.activity).map((a) => (
          <li key={a.id} className="py-3">
            <p className="wrap-anywhere"><span className="font-medium">{a.name ?? 'Someone'}</span> {sentence(a)}</p>
            <p className="text-sm text-gray-400 wrap-anywhere">{when.format(a.at)} · {a.ip}</p>
          </li>
        ))}
      </ul>
      {q.hasNextPage && <button type="button" className="button-quiet mt-4 w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>Show more</button>}
    </section>
  );
}
