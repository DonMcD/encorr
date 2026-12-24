/** Recent searches stay on this device, apart for each person, and go away on signing out. */
const PREFIX = 'encorr-recent-';

export function recentSearches(userId: number): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PREFIX + userId) ?? '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string').slice(0, 8) : [];
  } catch { return []; }
}
export function rememberSearch(userId: number, q: string) {
  const text = q.trim();
  if (!text) return;
  const others = recentSearches(userId).filter((s) => s.toLowerCase() !== text.toLowerCase());
  // Some browsers refuse storage in private windows. Search works without it.
  try { localStorage.setItem(PREFIX + userId, JSON.stringify([text, ...others].slice(0, 8))); } catch { /* not kept */ }
}
export function forgetSearches(userId: number) {
  try { localStorage.removeItem(PREFIX + userId); } catch { /* nothing kept */ }
}
