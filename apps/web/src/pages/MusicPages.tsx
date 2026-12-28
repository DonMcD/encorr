import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info } from 'lucide-react';
import { type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type AlbumPageData, type ArtistPageData, type DiscoverData, type User } from '../api.ts';
import { Art, GRID, MusicCard, TYPES } from '../components.tsx';
import { FollowButton } from '../FollowButton.tsx';
import { SongRow } from '../preview.tsx';
import { RequestButton } from '../RequestButton.tsx';
import { PageState, useTitle } from '../ui.tsx';
import { artistCards, Row } from './Discover.tsx';

const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const long = (iso: string) => (/^[1-9]\d{3}-\d\d-\d\d$/.test(iso) ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' }) : '');

function Header({ image, round, children }: { image: string; round?: boolean; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <>
      {image && <div aria-hidden className="glow pointer-events-none absolute inset-x-0 top-0 -z-10 h-[32rem] overflow-hidden md:left-60"><img src={image} alt="" className="size-full animate-appear scale-125 object-cover opacity-45 blur-[70px] saturate-150" /></div>}
      <button type="button" onClick={() => (history.state?.idx > 0 ? navigate(-1) : navigate('/'))} className="mt-[max(0.75rem,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/15" aria-label="Back"><ArrowLeft size={20} aria-hidden /></button>
      <header className="mt-4 flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:gap-8 sm:text-left">
        <Art src={image} round={!!round} className="w-60 shrink-0 shadow-2xl shadow-black/50 lg:w-64" />
        <div className="min-w-0 space-y-4">{children}</div>
      </header>
    </>
  );
}

/** The shape of the page while it loads, so nothing jumps when it arrives. */
function Placeholder({ round }: { round?: boolean }) {
  const line = 'animate-pulse rounded-full bg-gray-800';
  return (
    <>
      <p role="status" className="sr-only">Loading…</p>
      <div aria-hidden className="mt-[calc(max(0.75rem,env(safe-area-inset-top))+3.75rem)] flex flex-col items-center gap-6 sm:flex-row sm:items-end sm:gap-8">
        <div className={`aspect-square w-60 shrink-0 animate-pulse bg-gray-800 lg:w-64 ${round ? 'rounded-full' : 'rounded-lg'}`} />
        <div className="flex flex-col items-center gap-4 sm:items-start"><div className={`h-10 w-64 ${line}`} /><div className={`h-5 w-40 ${line}`} /><div className={`h-11 w-40 ${line}`} /></div>
      </div>
      {!round && <div aria-hidden className="mt-10 max-w-3xl space-y-7 px-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className={`h-4 ${line}`} />)}</div>}
    </>
  );
}
const total = (seconds: number) => { const m = Math.round(seconds / 60); return m < 60 ? `${m} minute${m === 1 ? '' : 's'}` : `${Math.floor(m / 60)} hr ${m % 60} min`; };

export function AlbumPage({ user }: { user: User }) {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['album', id], queryFn: () => api<AlbumPageData>(`/albums/${id}`) });
  useTitle(q.data?.title);
  if (!q.data) return q.error ? <PageState error={q.error} retry={() => q.refetch()} /> : <Placeholder />;
  const a = q.data;
  return (
    <>
      <Header image={a.image}>
        <div>
          <h1 className="text-3xl font-bold text-balance wrap-anywhere md:text-5xl">{a.title}</h1>
          <p className="mt-1"><Link to={`/artist/${a.artistId}`} className="inline-block py-1.5 text-xl text-brand-light underline-offset-4 hover:underline">{a.artist}</Link></p>
          <p className="text-sm text-gray-300">{[TYPES[a.type] ?? 'Album', long(a.date)].filter(Boolean).join(' · ')}</p>
        </div>
        <RequestButton item={{ kind: 'album', id: a.id, title: a.title, artist: a.artist, image: a.image }} status={a.status} user={user} />
      </Header>
      {a.tracks.length > 0 && (
        <section aria-label="Songs" className="mt-10 max-w-3xl">
          <ol className="-mx-3">{a.tracks.map((t, i) => <li key={t.id}><SongRow id={t.id} title={t.title} number={i + 1} time={minutes(t.seconds)} playable={t.preview} /></li>)}</ol>
          <p className="mt-4 text-sm text-gray-400">{a.tracks.length === 1 ? '1 song' : `${a.tracks.length} songs`}, {total(a.tracks.reduce((n, t) => n + t.seconds, 0))}{a.tracks.some((t) => t.preview) && '. Press a song to hear 30 seconds of it.'}</p>
        </section>
      )}
    </>
  );
}

const GROUPS = [['album', 'Albums'], ['ep', 'EPs'], ['single', 'Singles'], ['compile', 'Compilations']] as const;

/** Says what is already on its way or here, so nobody asks for the whole artist without knowing. */
function AlreadyThere({ albums }: { albums: ArtistPageData['albums'] }) {
  const asked = albums.filter((a) => a.status === 'pending' || a.status === 'requested' || a.status === 'downloading');
  const here = albums.filter((a) => a.status === 'available' || a.status === 'partial');
  if (!asked.length && !here.length) return null;
  const count = (list: typeof albums) => `${list.length} ${list.every((a) => a.type === 'album') ? 'album' : 'release'}${list.length === 1 ? '' : 's'}`;
  const text = [asked.length && `${count(asked)} already requested`, here.length && `${count(here)} already in the library`].filter(Boolean).join(' · ');
  return <p className="flex items-start justify-center gap-2 text-sm text-gray-300 sm:justify-start"><Info size={18} className="mt-px shrink-0" aria-hidden />{text}</p>;
}

function Similar({ id }: { id: number }) {
  const q = useQuery({ queryKey: ['similar', id], queryFn: () => api<{ artists: DiscoverData['artists'] }>(`/artists/${id}/similar`), staleTime: 5 * 60_000 });
  // Left out when there is nothing to show, because the rest of the page still works.
  return q.data?.artists.length ? <Row title="Similar artists">{artistCards(q.data.artists)}</Row> : null;
}

export function ArtistPage({ user }: { user: User }) {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['artist', id], queryFn: () => api<ArtistPageData>(`/artists/${id}`) });
  useTitle(q.data?.name);
  if (!q.data) return q.error ? <PageState error={q.error} retry={() => q.refetch()} /> : <Placeholder round />;
  const a = q.data;
  const albumCount = a.albums.filter((x) => x.type === 'album').length;
  return (
    <>
      <Header image={a.image} round>
        <h1 className="text-3xl font-bold text-balance wrap-anywhere md:text-5xl">{a.name}</h1>
        <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
          <RequestButton item={{ kind: 'artist', id: a.id, title: a.name, artist: a.name, image: a.image, albumCount }} status={a.status} user={user} />
          <FollowButton id={a.id} />
        </div>
        {!a.status && <AlreadyThere albums={a.albums} />}
      </Header>
      {GROUPS.map(([type, title]) => {
        const albums = a.albums.filter((x) => x.type === type);
        return albums.length > 0 && (
          <section key={type} className="mt-10"><h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">{title}</h2>
            <ul className={GRID}>{albums.map((x) => <MusicCard key={x.id} to={`/album/${x.id}`} title={x.title} detail={x.year > '0000' ? x.year : ''} image={x.image} status={x.status} />)}</ul>
          </section>
        );
      })}
      <Similar id={a.id} />
    </>
  );
}
