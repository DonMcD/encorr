import * as client from 'openid-client';
import { z } from 'zod';
import type { Db } from '../db.ts';
import type { Secrets } from '../secrets.ts';
import { SignInError, type Proof } from './identities.ts';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const Issuer = z.string().trim().max(500).refine((s) => {
  if (!URL.canParse(s)) return false;
  const u = new URL(s);
  return (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.has(u.hostname))) && !u.username && !u.password && !u.search && !u.hash;
}, 'Enter the issuer address of your sign-in service. It must start with https://.')
  // The address people find in the documentation is often the full one.
  .transform((s) => s.replace(/\/\.well-known\/openid-configuration$/, ''));
export const OidcSettings = z.object({
  /** Shown on the sign-in button. */
  name: z.string().trim().min(1, 'Enter a name for the button.').max(40), issuer: Issuer, clientId: z.string().trim().min(1, 'Enter the client ID.').max(500),
  allowNew: z.boolean(), groupsClaim: z.string().trim().max(100).default('groups'),
  /** Which of the service's groups go into which Encorr group. The first match counts. */
  groups: z.array(z.object({ theirs: z.string().trim().min(1, 'Enter the group name from your sign-in service.').max(200), ours: z.number().int().positive() })).max(50).default([]),
});
export type OidcSettings = z.infer<typeof OidcSettings>;
const Saved = OidcSettings.extend({ secret: z.string() });
export interface OidcAttempt { verifier: string; state: string; nonce: string; back: string }

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Null when the service's groups are not used. */
export function groupFrom(s: Pick<OidcSettings, 'groups' | 'groupsClaim'>, claims: Record<string, unknown>): number | 'default' | null {
  if (!s.groups.length) return null;
  const value = claims[s.groupsClaim];
  const theirs = Array.isArray(value) ? value : [value];
  return s.groups.find((g) => theirs.includes(g.theirs))?.ours ?? 'default';
}

export function createOidc(db: Db, secrets: Secrets, call: typeof fetch = fetch) {
  const read = () => { const r = db.prepare("SELECT value FROM setting WHERE key='oidc'").get(); return r ? Saved.parse(JSON.parse(r.value as string)) : null; };
  let known: { key: string; config: client.Configuration; until: number } | null = null;

  async function connect(s: OidcSettings, secret: string): Promise<client.Configuration> {
    const key = JSON.stringify([s.issuer, s.clientId, secret]);
    if (known?.key === key && Date.now() < known.until) return known.config;
    const insecure = s.issuer.startsWith('http:');
    const options = { [client.customFetch]: call as client.CustomFetch, timeout: 10, ...(insecure ? { execute: [client.allowInsecureRequests] } : {}) };
    try {
      const discover = (issuer: string) => client.discovery(new URL(issuer), s.clientId, secret, undefined, options);
      const found = await discover(s.issuer).catch((e) => {
        // Some issuers end in a slash, such as Authentik's, and it is easily lost when the address is copied. Nothing else may differ.
        if ((e as { code?: string }).code !== 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED') throw e;
        return discover(s.issuer.endsWith('/') ? s.issuer.slice(0, -1) : `${s.issuer}/`);
      });
      const metadata = found.serverMetadata();
      const algs = metadata.id_token_signing_alg_values_supported;
      if (algs?.length && algs.every((a) => a.startsWith('HS'))) throw new SignInError('Your sign-in service has no signing key for Encorr. Choose one there (in Authentik, open the provider and set Signing Key), then save again.');
      const post = metadata.token_endpoint_auth_methods_supported?.includes('client_secret_post');
      const config = new client.Configuration(metadata, s.clientId, secret, post ? client.ClientSecretPost(secret) : client.ClientSecretBasic(secret));
      config[client.customFetch] = call as client.CustomFetch;
      config.timeout = 10;
      if (insecure) client.allowInsecureRequests(config);
      // Check the signature on every ID token as well, not only the connection it came over.
      client.enableNonRepudiationChecks(config);
      known = { key, config, until: Date.now() + 3_600_000 };
      return config;
    } catch (e) {
      if (e instanceof SignInError) throw e;
      console.error(`The sign-in service could not be read. ${e}`);
      throw new SignInError('Encorr could not read the settings of the sign-in service. Check the issuer address.');
    }
  }
  const current = () => {
    const s = read();
    if (!s) throw new SignInError('This way of signing in is turned off.', 404);
    return { s, secret: secrets.decrypt(s.secret, 'oidc') };
  };

  return {
    get(): OidcSettings | null { const s = read(); return s && OidcSettings.parse(s); },
    /** The saved secret is only kept for the same issuer, so it cannot be sent anywhere new. */
    async save(s: OidcSettings, secret?: string) {
      const old = read();
      const plain = secret || (old && old.issuer === s.issuer ? secrets.decrypt(old.secret, 'oidc') : null);
      if (!plain) throw new SignInError('Enter the client secret for this address.', 400);
      known = null;
      await connect(s, plain);
      const value = JSON.stringify({ ...s, secret: secrets.encrypt(plain, 'oidc') });
      db.prepare("INSERT INTO setting VALUES('oidc',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value);
    },
    turnOff: () => { db.prepare("DELETE FROM setting WHERE key='oidc'").run(); known = null; },
    async start(back: string) {
      const { s, secret } = current();
      const config = await connect(s, secret);
      const attempt: OidcAttempt = { verifier: client.randomPKCECodeVerifier(), state: client.randomState(), nonce: client.randomNonce(), back };
      const groups = s.groups.length > 0 && config.serverMetadata().scopes_supported?.includes('groups');
      const url = client.buildAuthorizationUrl(config, {
        redirect_uri: back, scope: `openid email profile${groups ? ' groups' : ''}`, state: attempt.state, nonce: attempt.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(attempt.verifier), code_challenge_method: 'S256',
      });
      return { attempt, url: url.href };
    },
    async prove(attempt: OidcAttempt, search: string): Promise<Proof> {
      const { s, secret } = current();
      const config = await connect(s, secret);
      const answer = new URL(attempt.back);
      answer.search = search;
      try {
        const tokens = await client.authorizationCodeGrant(config, answer, { pkceCodeVerifier: attempt.verifier, expectedState: attempt.state, expectedNonce: attempt.nonce, idTokenExpected: true });
        const id = tokens.claims()!;
        let claims: Record<string, unknown> = { ...id };
        const wantsGroups = s.groups.length > 0 && claims[s.groupsClaim] === undefined;
        if ((!text(claims.email) || !text(claims.name) || wantsGroups) && config.serverMetadata().userinfo_endpoint) claims = { ...(await client.fetchUserInfo(config, tokens.access_token, id.sub)), ...claims };
        const email = text(claims.email);
        const name = (text(claims.name) ?? text(claims.preferred_username) ?? email ?? 'New member').slice(0, 80);
        // The issuer is part of the ID, because another service could reuse the same number.
        return { provider: 'oidc', subject: `${id.iss}|${id.sub}`, label: (text(claims.preferred_username) ?? email ?? name).slice(0, 200), name, email, group: groupFrom(s, claims) };
      } catch (e) {
        if (e instanceof client.AuthorizationResponseError) throw new SignInError(e.error === 'access_denied' ? 'The sign-in service did not let you in.' : 'The sign-in was not finished. Try again.');
        console.error(`Single sign-on failed. ${e}${e instanceof Error && e.cause ? ` ${String((e.cause as Error).message ?? '')}` : ''}`);
        throw new SignInError('The sign-in service’s answer could not be checked. Try again, or ask an admin to look at the Encorr log.');
      }
    },
  };
}
export type Oidc = ReturnType<typeof createOidc>;
