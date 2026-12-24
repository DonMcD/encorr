import { CheckCircle2, CircleDashed, Clock, Download, Music, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ItemStatus, RequestStatus } from './api.ts';

type Badge = { label: string; Icon: LucideIcon; tone: string };
const REQUESTED: Badge = { label: 'Requested', Icon: Clock, tone: 'bg-brand text-ink' };
const BADGES: Record<Exclude<ItemStatus, null> | RequestStatus, Badge> = {
  available: { label: 'Available', Icon: CheckCircle2, tone: 'bg-green-700 text-white' },
  partial: { label: 'Partly available', Icon: CircleDashed, tone: 'bg-teal-700 text-white' },
  downloading: { label: 'Downloading', Icon: Download, tone: 'bg-sky-700 text-white' },
  requested: REQUESTED, approved: REQUESTED, sent: REQUESTED,
  pending: { label: 'Waiting for approval', Icon: Clock, tone: 'bg-amber-300 text-amber-950' },
  needs_match: { label: 'Needs help', Icon: TriangleAlert, tone: 'bg-amber-300 text-amber-950' },
  declined: { label: 'Declined', Icon: XCircle, tone: 'bg-red-800 text-white' },
  failed: { label: 'Failed', Icon: XCircle, tone: 'bg-red-800 text-white' },
};

/** Always an icon as well as a colour. `small` hides the words from view, but not from screen readers. */
export function StatusBadge({ status, small }: { status: keyof typeof BADGES; small?: boolean }) {
  const { label, Icon, tone } = BADGES[status];
  if (small) return <span title={label} className={`grid size-7 place-items-center rounded-full shadow-md ${tone}`}><Icon size={17} aria-hidden /><span className="sr-only">{label}</span></span>;
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium whitespace-nowrap ${tone}`}><Icon size={15} aria-hidden />{label}</span>;
}

export function Art({ src, round, className = '' }: { src: string; round?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`grid aspect-square place-items-center overflow-hidden bg-gray-800 ring-1 ring-gray-700 ${round ? 'rounded-full' : 'rounded-xl'} ${className}`}>
      {src && !broken ? <img src={src} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} /> : <Music size="35%" className="text-gray-500" aria-hidden />}
    </div>
  );
}

export function MusicCard({ to, title, detail, reason, image, round, status }: { to: string; title: string; detail: string; reason?: string; image: string; round?: boolean; status: ItemStatus }) {
  return (
    <li className="min-w-0">
      <Link to={to} className={`group block rounded-xl ${round ? 'text-center' : ''}`}>
        <div className="relative transition-transform group-hover:scale-[1.03]">
          <Art src={image} round={!!round} />
          {status && <span className="absolute top-2 right-2"><StatusBadge status={status} small /></span>}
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
