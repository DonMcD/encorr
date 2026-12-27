import { ArrowDown, Check, CircleAlert, Clock, Contrast, Music, X, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ItemStatus, RequestStatus } from './api.ts';

// Few colours, so the covers stand out: violet is on its way, white is here, amber needs someone, red went wrong.
const [MOVING, HERE, ASKING, WRONG, OVER] = ['text-brand-light', 'text-white', 'text-amber-200', 'text-red-300', 'text-gray-400'];
/** `short` is for covers, where a long label does not fit. */
type Badge = { label: string; short?: string; Icon: LucideIcon; tone: string };
const REQUESTED: Badge = { label: 'Requested', Icon: Clock, tone: MOVING };
const BADGES: Record<Exclude<ItemStatus, null> | RequestStatus, Badge> = {
  available: { label: 'Available', Icon: Check, tone: HERE },
  partial: { label: 'Partly available', Icon: Contrast, tone: HERE },
  downloading: { label: 'Downloading', Icon: ArrowDown, tone: MOVING },
  requested: REQUESTED, approved: REQUESTED, sent: REQUESTED,
  pending: { label: 'Waiting for approval', short: 'Needs approval', Icon: Clock, tone: ASKING },
  needs_match: { label: 'Needs help', Icon: CircleAlert, tone: ASKING },
  declined: { label: 'Declined', Icon: X, tone: OVER },
  failed: { label: 'Error', Icon: CircleAlert, tone: WRONG },
};

/** Always words and a shape as well as a colour. `cover` is for on top of a picture, so it brings its own background. */
export function StatusBadge({ status, cover }: { status: keyof typeof BADGES; cover?: boolean }) {
  const { label, short, Icon, tone } = BADGES[status];
  if (cover) return <span className="inline-flex items-center gap-1.5 rounded-md bg-gray-950/80 px-2 py-1 text-xs font-medium whitespace-nowrap text-white backdrop-blur-md"><Icon size={13} strokeWidth={2.25} className={tone} aria-hidden />{short ?? label}</span>;
  return <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap text-gray-100"><Icon size={16} className={tone} aria-hidden />{label}</span>;
}

export function Art({ src, round, className = '' }: { src: string; round?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false);
  const [ready, setReady] = useState(false);
  return (
    <div className={`grid aspect-square place-items-center overflow-hidden bg-gray-800 ${round ? 'rounded-full' : 'rounded-lg'} ${className}`}>
      {src && !broken ? <img src={src} alt="" loading="lazy" ref={(img) => { if (img?.complete) setReady(true); }} onLoad={() => setReady(true)} className={`size-full object-cover transition-opacity duration-300 ${ready ? '' : 'opacity-0'}`} onError={() => setBroken(true)} /> : <Music size="35%" className="text-gray-500" aria-hidden />}
    </div>
  );
}

export function MusicCard({ to, title, detail, reason, image, round, status, action }: { action?: ReactNode; to: string; title: string; detail: string; reason?: string; image: string; round?: boolean; status: ItemStatus | RequestStatus }) {
  return (
    <li className="relative min-w-0">
      <Link to={to} className={`group block rounded-lg ${round ? 'text-center' : ''}`}>
        <div className="relative transition duration-200 group-hover:brightness-110 group-active:scale-[0.98]">
          <Art src={image} round={!!round} />
          {status && <span className={`absolute flex ${round ? 'inset-x-0 bottom-0 justify-center' : 'top-2 left-2'}`}><StatusBadge status={status} cover /></span>}
        </div>
        <p className="mt-2.5 truncate font-medium" title={title}>{title}</p>
        {detail && <p className="truncate text-sm text-gray-400">{detail}</p>}
        {reason && <p className="mt-0.5 line-clamp-2 text-xs text-brand-light wrap-anywhere">{reason}</p>}
      </Link>
      {/* Beside the link, not in it: a button inside a link confuses screen readers. */}
      {action && <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-square items-end justify-end p-2 *:pointer-events-auto">{action}</div>}
    </li>
  );
}

export const GRID = 'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6';
/** Most things are albums, so only the others say what they are. */
export const by = (artist: string, type: string) => (type === 'album' || !TYPES[type] ? artist : `${artist} · ${TYPES[type]}`);
export const TYPES: Record<string, string> = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Compilation' };
