import { isIPv6 } from 'node:net';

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
      // Oldest entries go first, so made-up addresses cannot fill the memory.
      if (seen.size > 20_000) seen.delete(seen.keys().next().value!);
      return 0;
    },
    clear(key: string) { seen.delete(key); },
  };
}

/** One IPv6 customer controls a whole /64 block, so it counts as one address. */
export function addressKey(ip: string): string {
  if (!isIPv6(ip)) return ip;
  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) return ip.slice(7);
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).map((p) => parseInt(p, 16).toString(16)).join(':') + '::/64';
}
