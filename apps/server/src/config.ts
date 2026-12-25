import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const Env = z.object({
  CONFIG_DIR: z.string().default('data/config'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(5056),
  /** Address people use, such as https://encorr.example.com. */
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
});

export interface Config { dir: string; dbPath: string; host: string; port: number; publicUrl: URL | null }

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Compose files often pass unset values as empty strings.
  const e = Env.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  const dir = resolve(e.CONFIG_DIR);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
    for (const file of ['encorr.db', 'secret.key'].map((f) => join(dir, f))) if (existsSync(file)) accessSync(file, constants.R_OK | constants.W_OK);
  } catch {
    const me = process.getuid ? ` Encorr runs as user ${process.getuid()}, group ${process.getgid!()}, which must own that folder and everything in it.` : '';
    throw new Error(`Encorr cannot write to ${dir}.${me}`);
  }
  return { dir, dbPath: join(dir, 'encorr.db'), host: e.HOST, port: e.PORT, publicUrl: e.PUBLIC_URL ? new URL(e.PUBLIC_URL) : null };
}
