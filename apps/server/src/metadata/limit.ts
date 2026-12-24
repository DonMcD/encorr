import { setTimeout as sleep } from 'node:timers/promises';

/** Thrown when an outside service is overloaded or has refused us for now. Trying again later may work. */
export class BusyError extends Error {}
export class NotFoundError extends Error {}

/** Allows at most `count` calls in any `windowMs`. Calls that would wait longer than `maxWaitMs` fail at once. */
export function createLimiter(count: number, windowMs: number, maxWaitMs: number) {
  let slots: number[] = [];
  return async function take(): Promise<void> {
    const now = Date.now();
    slots = slots.filter((t) => t > now - windowMs);
    const at = slots.length < count ? now : Math.max(now, slots[slots.length - count]! + windowMs);
    if (at - now > maxWaitMs) throw new BusyError('Too many requests are waiting');
    slots.push(at);
    if (at > now) await sleep(at - now);
  };
}

/** Short-lived memory cache. Identical requests made at the same time share one call. Failures are not kept. */
export function createCache<T>(ttlMs: number, maxItems: number) {
  const items = new Map<string, { value: Promise<T>; expires: number }>();
  return function cached(key: string, load: () => Promise<T>): Promise<T> {
    const hit = items.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = load();
    items.delete(key);
    items.set(key, { value, expires: Date.now() + ttlMs });
    value.catch(() => { if (items.get(key)?.value === value) items.delete(key); });
    if (items.size > maxItems) items.delete(items.keys().next().value!);
    return value;
  };
}
