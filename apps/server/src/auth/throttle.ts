/** Counts attempts in a moving window. `hit` returns the seconds to wait, or 0 when allowed. `cost` counts one attempt as several. */
export function createThrottle(max: number, windowMs: number, now: () => number = Date.now) {
  const seen = new Map<string, number[]>();
  return {
    hit(key: string, cost = 1): number {
      const t = now();
      const recent = (seen.get(key) ?? []).filter((x) => x > t - windowMs);
      const over = recent.length + cost - max;
      if (over > 0) return Math.max(1, Math.ceil(((recent[over - 1] ?? t) + windowMs - t) / 1000));
      for (let i = 0; i < cost; i++) recent.push(t);
      seen.delete(key);
      seen.set(key, recent);
      // Oldest entries go first, so made-up names cannot fill the memory.
      if (seen.size > 20_000) seen.delete(seen.keys().next().value!);
      return 0;
    },
    clear(key: string) { seen.delete(key); },
  };
}
