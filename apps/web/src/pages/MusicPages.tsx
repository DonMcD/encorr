import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, can, type AlbumPageData, type ArtistPageData, type DiscoverData, type User } from '../api.ts';
import { Art, GRID, MusicCard, StatusBadge, TYPES } from '../components.tsx';
import { FollowButton } from '../FollowButton.tsx';
import { PreviewButton } from '../preview.tsx';
import { RequestDialog } from '../RequestDialog.tsx';
import { PageState, useTitle } from '../ui.tsx';
import { artistCards, Row } from './Discover.tsx';

const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const long = (iso: string) => (/^[1-9]\d{3}-\d\d-\d\d$/.test(iso) ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' }) : '');

function Header({ image, round, children }: { image: string; round?: boolean; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => (history.state?.idx > 0 ? navigate(-1) : navigate('/'))} className="mt-[max(0.75rem,env(safe-area-inset-top))] -ml-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-gray-300 hover:text-white"><ArrowLeft size={20} aria-hidden />Back</button>
      <header className="mt-2 flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:text-left">
        <Art src={image} round={!!round} className="w-48 shrink-0 shadow-2xl sm:w-56" />
        <div className="min-w-0 space-y-3">{children}</div>
      </header>
    </>
  );
}

export function AlbumPage({ user }: { user: User }) {
  const { id = '' } = useParams();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['album', id], queryFn: () => api<AlbumPageData>(`/albums/${id}`) });
  useTitle(q.data?.title);
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const a = q.data;
  return (
    <>
      <Header image={a.image}>
        <p className="text-sm font-medium text-brand-light">{TYPES[a.type] ?? 'Album'}</p>
        <h1 className="text-3xl font-bold wrap-anywhere md:text-4xl">{a.title}</h1>
        <p className="text-gray-300"><Link to={`/artist/${a.artistId}`} className="inline-block py-2.5 font-semibold text-white underline-offset-4 hover:underline">{a.artist}</Link>{long(a.date) && ` · ${long(a.date)}`}</p>
        {a.status && <StatusBadge status={a.status} />}
        {!a.status && can(user, 'request.albums') && <button type="button" className="button w-full sm:w-auto" onClick={() => setAsking(true)}><Plus size={20} aria-hidden />Request album</button>}
      </Header>
      {a.tracks.length > 0 && (
        <section className="mt-8 max-w-3xl">
          <h2 className="mb-2 text-xl font-bold">Songs</h2>
          <ol className="divide-y divide-gray-800">
            {a.tracks.map((t, i) => (
              <li key={t.id} className="flex min-h-14 items-center gap-3 py-1.5"><span className="w-6 shrink-0 text-right text-sm text-gray-400 tabular-nums">{i + 1}</span><span className="min-w-0 flex-1 wrap-anywhere">{t.title}</span><span className="text-sm text-gray-400 tabular-nums">{minutes(t.seconds)}</span>{a.tracks.some((x) => x.preview) && (t.preview ? <PreviewButton id={t.id} title={t.title} /> : <span className="w-11 shrink-0" />)}</li>
            ))}
          </ol>
        </section>
      )}
      {asking && <RequestDialog item={{ kind: 'album', id: a.id, title: a.title, artist: a.artist, image: a.image }} user={user} onClose={() => setAsking(false)} />}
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
  return <p className="flex items-start justify-center gap-2 text-sm text-brand-light sm:justify-start"><Info size={18} className="mt-px shrink-0" aria-hidden />{text}</p>;
}

function Similar({ id }: { id: number }) {
  const q = useQuery({ queryKey: ['similar', id], queryFn: () => api<{ artists: DiscoverData['artists'] }>(`/artists/${id}/similar`), staleTime: 5 * 60_000 });
  // Left out when there is nothing to show, because the rest of the page still works.
  return q.data?.artists.length ? <Row title="Similar artists">{artistCards(q.data.artists)}</Row> : null;
}

export function ArtistPage({ user }: { user: User }) {
  const { id = '' } = useParams();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['artist', id], queryFn: () => api<ArtistPageData>(`/artists/${id}`) });
  useTitle(q.data?.name);
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} />;
  const a = q.data;
  const albumCount = a.albums.filter((x) => x.type === 'album').length;
  return (
    <>
      <Header image={a.image} round>
        <p className="text-sm font-medium text-brand-light">Artist</p>
        <h1 className="text-3xl font-bold wrap-anywhere md:text-4xl">{a.name}</h1>
        <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
          {a.status ? <StatusBadge status={a.status} /> : can(user, 'request.artists') && <button type="button" className="button w-full sm:w-auto" onClick={() => setAsking(true)}><Plus size={20} aria-hidden />Request artist</button>}
          <FollowButton id={a.id} />
        </div>
        {!a.status && <AlreadyThere albums={a.albums} />}
      </Header>
      {GROUPS.map(([type, title]) => {
        const albums = a.albums.filter((x) => x.type === type);
        return albums.length > 0 && (
          <section key={type} className="mt-10"><h2 className="mb-4 text-xl font-bold">{title}</h2>
            <ul className={GRID}>{albums.map((x) => <MusicCard key={x.id} to={`/album/${x.id}`} title={x.title} detail={x.year > '0000' ? x.year : ''} image={x.image} status={x.status} />)}</ul>
          </section>
        );
      })}
      <Similar id={a.id} />
      {asking && <RequestDialog item={{ kind: 'artist', id: a.id, title: a.name, artist: a.name, image: a.image, albumCount }} user={user} onClose={() => setAsking(false)} />}
    </>
  );
}
