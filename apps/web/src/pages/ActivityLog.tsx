import { useInfiniteQuery } from '@tanstack/react-query';
import { api, ROLES, type Activity } from '../api.ts';
import { PageState } from '../ui.tsx';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function sentence({ action, detail: d }: Activity): string {
  const role = ROLES[d.role as keyof typeof ROLES];
  switch (action) {
    case 'setup': return 'set up Encorr';
    case 'login': return 'signed in';
    case 'login_failed': return 'failed to sign in';
    case 'password_changed': return 'changed their password';
    case 'password_reset': return 'used a password reset link';
    case 'joined': return 'joined with an invite';
    case 'invited': return `created an invite${d.note ? ` for ${d.note}` : ''} (${role})`;
    case 'invite_cancelled': return 'cancelled an invite';
    case 'reset_link': return `created a password reset link for ${d.name}`;
    case 'person_changed': return d.disabled === true ? `disabled ${d.name}’s account` : d.disabled === false ? `enabled ${d.name}’s account` : `changed ${d.name}’s settings${role ? ` (${role})` : ''}`;
    case 'person_deleted': return `deleted ${d.name}’s account`;
    case 'new_member_settings': return 'changed the settings for new members';
    case 'lidarr_settings': return 'changed the Lidarr settings';
    case 'notification_settings': return `changed ${d.channel === 'discord' ? 'Discord' : 'webhook'} notifications`;
    case 'notifications_off': return `turned off ${d.channel === 'discord' ? 'Discord' : 'webhook'} notifications`;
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
