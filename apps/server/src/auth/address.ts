import type { FastifyRequest } from 'fastify';

/** The address this person has Encorr open at. The same install can have several, such as one at home and one on the internet. */
export function openAddress(req: FastifyRequest): string {
  const { origin } = req.headers;
  // The browser's own word, sent with every change. It is right even when a proxy does not say that it uses HTTPS.
  if (origin && URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol)) return new URL(origin).origin;
  return `${req.protocol}://${req.headers.host}`;
}
