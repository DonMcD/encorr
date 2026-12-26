import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellPlus, BellRing } from 'lucide-react';
import { api, type Following } from './api.ts';
import { Problem } from './ui.tsx';

export const useFollowing = () => useQuery({ queryKey: ['following'], queryFn: () => api<Following>('/me/following'), staleTime: 60_000 });
export function useFollow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: number; on: boolean }) => api(`/me/following/${id}`, { method: on ? 'PUT' : 'DELETE' }),
    onSettled: () => Promise.all(['following', 'news'].map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });
}

export function FollowButton({ id }: { id: number }) {
  const list = useFollowing();
  const follow = useFollow();
  if (!list.data) return null;
  const on = list.data.artists.some((a) => a.id === id);
  return (
    <>
      <button type="button" aria-pressed={on} className="button-quiet w-full sm:w-auto" disabled={follow.isPending} onClick={() => follow.mutate({ id, on: !on })}>
        {on ? <BellRing size={20} className="text-brand-light" aria-hidden /> : <BellPlus size={20} aria-hidden />}{on ? 'Following' : 'Follow'}
      </button>
      {on && <p className="w-full text-sm text-gray-300">New albums will appear on Discover. Nothing is downloaded.</p>}
      {follow.isError && <div className="w-full"><Problem error={follow.error} /></div>}
    </>
  );
}
