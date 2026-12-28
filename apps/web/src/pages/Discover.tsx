import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api, type DiscoverData, type ForYouData, type GenreData, type GenreLink, type NewsData, type RequestList } from '../api.ts';
import { by, GRID, MusicCard } from '../components.tsx';
import { PageState, Problem, useTitle } from '../ui.tsx';

/** A row that scrolls sideways: swipe on a phone, buttons for a mouse. */
export function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const move = (way: 1 | -1) => list.current?.scrollBy({ left: way * list.current.clientWidth * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const [more, setMore] = useState({ back: false, on: false });
  useEffect(() => {
    const ul = list.current!;
    const look = () => setMore((old) => {
      const next = { back: ul.scrollLeft > 4, on: ul.scrollLeft + ul.clientWidth < ul.scrollWidth - 4 };
      return next.back === old.back && next.on === old.on ? old : next;
    });
    look();
    ul.addEventListener('scroll', look, { passive: true });
    const size = new ResizeObserver(look);
    size.observe(ul);
    return () => { ul.removeEventListener('scroll', look); size.disconnect(); };
  }, [children]);
  const arrow = 'hidden size-11 place-items-center rounded-full text-gray-300 transition hover:bg-white/10 hover:text-white disabled:opacity-25 disabled:hover:bg-transparent md:grid';
  return (
    <section className="mt-10">
      <div className="mb-2 flex min-h-11 items-center"><div className="min-w-0 flex-1"><h2 className="text-xl font-bold tracking-tight md:text-2xl">{title}</h2>{note && <p className="text-sm text-gray-400 wrap-anywhere">{note}</p>}</div>
        {(more.back || more.on) && <><button type="button" className={arrow} disabled={!more.back} onClick={() => move(-1)} aria-label={`${title}: back`}><ChevronLeft size={22} aria-hidden /></button>
        <button type="button" className={arrow} disabled={!more.on} onClick={() => move(1)} aria-label={`${title}: more`}><ChevronRight size={22} aria-hidden /></button></>}
      </div>
      <ul ref={list} className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-4 overflow-x-auto px-4 py-2 *:w-40 *:shrink-0 *:snap-start sm:*:w-48 md:gap-5 md:-mx-8 md:scroll-px-8 md:px-8">{children}</ul>
    </section>
  );
}
const Waiting = () => <>{Array.from({ length: 8 }, (_, i) => <li key={i} aria-hidden><div className="aspect-square animate-pulse rounded-lg bg-gray-800" /><div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-gray-800" /></li>)}</>;

type Albums = DiscoverData['albums'];
const albumCards = (albums: Albums) => albums.map((a) => <MusicCard key={a.id} to={`/album/${a.id}`} title={a.title} detail={by(a.artist, a.type)} image={a.image} status={a.status} />);
export const artistCards = (artists: DiscoverData['artists']) => artists.map((a) => <MusicCard key={a.id} to={`/artist/${a.id}`} title={a.name} detail="" image={a.image} round status={a.status} />);

export function GenreLinks({ genres }: { genres: GenreLink[] }) {
  return <ul className="flex flex-wrap gap-3">{genres.map((g) => <li key={g.id}><Link to={`/genre/${encodeURIComponent(g.id)}`} className="button-quiet">{g.name}</Link></li>)}</ul>;
}

const list = (names: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
/** Made from this person's own requests. */
function ForYou() {
  const q = useQuery({
    queryKey: ['for-you'], queryFn: () => api<{ suggestions: ForYouData }>('/discover/for-you'), staleTime: 5 * 60_000,
    // A new list is on its way, so look again shortly.
    refetchInterval: (query) => (query.state.data?.suggestions?.updating ? 5000 : false),
  });
  // The rest of the page still works without it.
  if (q.isError) return null;
  if (!q.data) return <Row title="Albums for you" note="Finding music you might like…"><Waiting /></Row>;
  const s = q.data.suggestions;
  if (!s) return <section className="mt-8"><h2 className="text-xl font-bold tracking-tight md:text-2xl">For you</h2><p className="mt-1 text-gray-300">Request something you love, and music like it will appear here.</p></section>;
  return (
    <>
      {s.albums.length > 0 && <Row title="Albums for you" note={`Because you requested ${list(s.basedOn)}`}>{s.albums.map((a) => <MusicCard key={a.id} to={`/album/${a.id}`} title={a.title} detail={a.artist} image={a.image} status={a.status} />)}</Row>}
      {s.artists.length > 0 && <Row title="Artists for you">{s.artists.map((a) => <MusicCard key={a.id} to={`/artist/${a.id}`} title={a.name} detail="" image={a.image} round status={a.status} />)}</Row>}
    </>
  );
}

/** New albums by artists this person follows. Showing them clears the count in the menu. */
function FromFollowed() {
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['news', 'list'], queryFn: () => api<NewsData>('/me/news') });
  const albums = q.data?.albums;
  useEffect(() => {
    const unseen = albums?.filter((a) => a.isNew) ?? [];
    if (!unseen.length) return;
    // The list itself is not loaded again, so “New” stays until the next visit.
    api('/me/news/seen', { method: 'POST', body: { until: Math.max(...unseen.map((a) => a.foundAt)) } }).then(() => client.invalidateQueries({ queryKey: ['news', 'count'] }), () => {});
  }, [albums, client]);
  if (!albums?.length) return null;
  return <Row title="New from artists you follow">{albums.map((a) => <MusicCard key={a.id} to={`/album/${a.id}`} title={a.title} detail={by(a.artist, a.type)} {...(a.isNew ? { reason: 'New' } : {})} image={a.image} status={a.status} />)}</Row>;
}

export function Discover() {
  const stale = { staleTime: 5 * 60_000 };
  const home = useQuery({ queryKey: ['discover'], queryFn: () => api<DiscoverData & { genres: { id: number; name: string }[] }>('/discover'), ...stale });
  const fresh = useQuery({ queryKey: ['discover', 'new'], queryFn: () => api<{ albums: Albums }>('/discover/new'), ...stale });
  const recent = useQuery({ queryKey: ['requests', 'recent'], queryFn: () => api<RequestList>('/requests?limit=12') });
  return (
    <>
      {!!recent.data?.requests.length && <Row title="Recent requests">{recent.data.requests.map((r) => <MusicCard key={r.id} to={`/${r.kind}/${r.deezerId}`} title={r.title} detail={r.kind === 'album' ? r.artist : 'Artist'} image={r.image} round={r.kind === 'artist'} status={r.status} />)}</Row>}
      <FromFollowed />
      <ForYou />
      {home.isError ? <div className="mx-auto mt-10 max-w-md space-y-4"><Problem error={home.error} /><button type="button" className="button-quiet w-full" onClick={() => home.refetch()}>Try again</button></div> : <>
        <Row title="Popular albums">{home.data ? albumCards(home.data.albums) : <Waiting />}</Row>
        {/* Left out when there is nothing to show, because the rest of the page still works. */}
        {!fresh.isError && fresh.data?.albums.length !== 0 && <Row title="New releases">{fresh.data ? albumCards(fresh.data.albums) : <Waiting />}</Row>}
        <Row title="Popular artists">{home.data ? artistCards(home.data.artists) : <Waiting />}</Row>
        {home.data && <section className="mt-10"><h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">Genres</h2><GenreLinks genres={home.data.genres} /><p className="mt-4 text-sm text-gray-400">Looking for something else? Search for any genre, such as shoegaze or bossa nova.</p></section>}
      </>}
    </>
  );
}

export function GenrePage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['discover', 'genre', id], queryFn: () => api<GenreData>(/^\d+$/.test(id) ? `/discover/genres/${id}` : `/discover/genre-names/${encodeURIComponent(id)}`), staleTime: 5 * 60_000 });
  useTitle(q.data?.name);
  if (!q.data) return <PageState error={q.error} retry={() => q.refetch()} {...(/^\d+$/.test(id) ? {} : { loading: 'Finding music in this genre… The first time can take up to 20 seconds.' })} />;
  return (
    <>
      <Link to="/" aria-label="Back to Discover" className="mt-[max(0.75rem,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/15"><ArrowLeft size={20} aria-hidden /></Link>
      <h1 className="mt-4 text-4xl font-bold">{q.data.name}</h1>
      {q.data.artists.length > 0 && <Row title="Popular artists">{artistCards(q.data.artists)}</Row>}
      {q.data.albums.length > 0 && <section className="mt-8"><h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">Popular albums</h2><ul className={GRID}>{albumCards(q.data.albums)}</ul></section>}
      {!q.data.artists.length && !q.data.albums.length && <p className="pt-12 text-center text-gray-300">There is nothing here right now.</p>}
      {q.data.credit && <p className="mt-8 text-sm text-gray-400">Artists chosen from genres on <a href="https://musicbrainz.org" target="_blank" rel="noreferrer" className="underline underline-offset-4">MusicBrainz</a>.</p>}
    </>
  );
}
