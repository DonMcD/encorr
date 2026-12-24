import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const Env = z.object({
  CONFIG_DIR: z.string().default('data/config'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(5056),
  /** Address people use, such as https://encorr.example.com. */
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** Reverse proxy addresses whose forwarded headers are believed, separated by commas. */
  TRUST_PROXY: z.string().default(''),
});

export interface Config { dir: string; dbPath: string; host: string; port: number; publicUrl: URL | null; trustProxy: string[] }

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Compose files often pass unset values as empty strings.
  const e = Env.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  const trustProxy = e.TRUST_PROXY.split(',').map((s) => s.trim()).filter(Boolean);
  if (trustProxy.some((t) => t === 'true' || t === '*' || t.endsWith('/0'))) {
    throw new Error('TRUST_PROXY must list your proxy addresses. Trusting everyone would let visitors fake their address.');
  }
  const dir = resolve(e.CONFIG_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { dir, dbPath: join(dir, 'encorr.db'), host: e.HOST, port: e.PORT, publicUrl: e.PUBLIC_URL ? new URL(e.PUBLIC_URL) : null, trustProxy };
}
