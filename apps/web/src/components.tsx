import { Music } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ItemStatus, RequestStatus } from './api.ts';

/** Bold shapes made for the round badge, so they stay clear when small. Drawn on a 24 by 24 grid. */
const SHAPES = {
  check: <path d="m5.5 12.8 4.3 4.2 8.7-9.5" />,
  arrow: <path d="M12 4.5v10M7.2 10.2 12 15l4.8-4.8M6 19.5h12" />,
  alert: <path d="M12 5v8.2M12 18.6v.1" />,
  clock: <path d="M12 5v7.4l4.6 2.8" />,
  cross: <path d="m7 7 10 10M17 7 7 17" />,
  half: <><circle cx="12" cy="12" r="7" /><path d="M12 5a7 7 0 0 1 0 14Z" fill="currentColor" /></>,
} satisfies Record<string, ReactNode>;

const TONES = {
  green: { disc: 'from-emerald-300 to-emerald-500', pill: 'border-emerald-400/30 bg-emerald-400/10', text: 'text-emerald-200' },
  teal: { disc: 'from-teal-200 to-teal-400', pill: 'border-teal-300/30 bg-teal-300/10', text: 'text-teal-100' },
  blue: { disc: 'from-sky-300 to-sky-500', pill: 'border-sky-400/30 bg-sky-400/10', text: 'text-sky-200' },
  violet: { disc: 'from-brand-light to-brand', pill: 'border-brand/40 bg-brand/15', text: 'text-brand-light' },
  amber: { disc: 'from-amber-200 to-amber-400', pill: 'border-amber-300/30 bg-amber-300/10', text: 'text-amber-200' },
  red: { disc: 'from-red-300 to-red-400', pill: 'border-red-400/30 bg-red-400/10', text: 'text-red-200' },
};

export function Mark({ shape, tone, className = 'size-5' }: { shape: keyof typeof SHAPES; tone: keyof typeof TONES; className?: string }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-full bg-linear-to-b text-ink ${TONES[tone].disc} ${className}`}>
      <svg viewBox="0 0 24 24" className="size-[68%]" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{SHAPES[shape]}</svg>
    </span>
  );
}

/** `short` is for covers, where a long label does not fit. */
type Badge = { label: string; short?: string; shape: keyof typeof SHAPES; tone: keyof typeof TONES };
const REQUESTED: Badge = { label: 'Requested', shape: 'clock', tone: 'violet' };
const BADGES: Record<Exclude<ItemStatus, null> | RequestStatus, Badge> = {
  available: { label: 'Available', shape: 'check', tone: 'green' },
  partial: { label: 'Partly available', shape: 'half', tone: 'teal' },
  downloading: { label: 'Downloading', shape: 'arrow', tone: 'blue' },
  requested: REQUESTED, approved: REQUESTED, sent: REQUESTED,
  pending: { label: 'Waiting for approval', short: 'Needs approval', shape: 'clock', tone: 'amber' },
  needs_match: { label: 'Needs help', shape: 'alert', tone: 'amber' },
  declined: { label: 'Declined', shape: 'cross', tone: 'red' },
  failed: { label: 'Error', shape: 'alert', tone: 'red' },
};

/** Always words and a shape as well as a colour. `cover` is for on top of a picture, so its background is solid. */
export function StatusBadge({ status, cover }: { status: keyof typeof BADGES; cover?: boolean }) {
  const { label, short, shape, tone } = BADGES[status];
  if (cover) return <span className={`inline-flex items-center gap-1.5 rounded-full bg-gray-900 py-1 pr-2.5 pl-1 text-xs font-semibold whitespace-nowrap shadow-lg shadow-black/40 ${TONES[tone].text}`}><Mark shape={shape} tone={tone} className="size-4.5" />{short ?? label}</span>;
  return <span className={`inline-flex items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-sm font-medium whitespace-nowrap ${TONES[tone].pill} ${TONES[tone].text}`}><Mark shape={shape} tone={tone} />{label}</span>;
}

export function Art({ src, round, className = '' }: { src: string; round?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`grid aspect-square place-items-center overflow-hidden bg-gray-800 ring-1 ring-gray-700 ${round ? 'rounded-full' : 'rounded-xl'} ${className}`}>
      {src && !broken ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} /> : <Music size="35%" className="text-gray-500" aria-hidden />}
    </div>
  );
}

export function MusicCard({ to, title, detail, reason, image, round, status }: { to: string; title: string; detail: string; reason?: string; image: string; round?: boolean; status: ItemStatus | RequestStatus }) {
  return (
    <li className="min-w-0">
      <Link to={to} className={`group block rounded-xl ${round ? 'text-center' : ''}`}>
        <div className="relative transition-transform group-hover:scale-[1.03]">
          <Art src={image} round={!!round} />
          {status && <span className={`absolute flex ${round ? 'inset-x-0 bottom-0 justify-center' : 'top-2 left-2'}`}><StatusBadge status={status} cover /></span>}
        </div>
        <p className="mt-2 line-clamp-2 font-semibold wrap-anywhere">{title}</p>
        {detail && <p className="line-clamp-2 text-sm text-gray-400 wrap-anywhere">{detail}</p>}
        {reason && <p className="mt-0.5 line-clamp-2 text-xs text-brand-light wrap-anywhere">{reason}</p>}
      </Link>
    </li>
  );
}

export const GRID = 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6';
export const TYPES: Record<string, string> = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Compilation' };
