import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent as KeyPress } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router';
import { api, type SearchItem, type SearchResult } from '../api.ts';
import { by, GRID, MusicCard } from '../components.tsx';
import { PreviewButton } from '../preview.tsx';
import { forgetSearches, recentSearches, rememberSearch } from '../recent.ts';
import { Problem, useTitle } from '../ui.tsx';
import { Discover, GenreLinks } from './Discover.tsx';

const detail = (i: SearchItem) =>
  i.kind === 'artist' ? '' : i.kind === 'song' ? `${i.artist} · on ${i.albumTitle}` : by(i.artist, i.type);

function Section({ title, items }: { title: string; items: SearchItem[] }) {
  if (!items.length) return null;
  return <section className="mt-10"><h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">{title}</h2><ul className={GRID}>{items.map((i) => <MusicCard key={i.id} to={i.kind === 'artist' ? `/artist/${i.id}` : `/album/${i.albumId}`} title={i.title} detail={detail(i)} image={i.image} round={i.kind === 'artist'} status={i.status} action={i.preview && <PreviewButton id={i.id} title={i.title} cover />} />)}</ul></section>;
}

/** Opening the keyboard at once would hide the page on a phone. */
const HAS_KEYBOARD = matchMedia('(pointer: fine)').matches;

/** The card nearest in the direction of an arrow key, judged by where the cards are on the screen. */
function neighbour(cards: HTMLElement[], from: HTMLElement, key: string): HTMLElement | undefined {
  const i = cards.indexOf(from);
  if (key === 'ArrowRight') return cards[i + 1];
  if (key === 'ArrowLeft') return cards[i - 1];
  const here = from.getBoundingClientRect();
  const away = (c: HTMLElement) => { const r = c.getBoundingClientRect(); return [(key === 'ArrowDown' ? r.top - here.top : here.top - r.top), Math.abs(r.left - here.left)] as const; };
  // Cards in one row can differ by a pixel or two.
  return cards.filter((c) => away(c)[0] > 20).toSorted((a, b) => { const [x, y] = [away(a), away(b)]; return Math.abs(x[0] - y[0]) > 20 ? x[0] - y[0] : x[1] - y[1]; })[0];
}

export function SearchPage({ userId }: { userId: number }) {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text.trim());
  const input = useRef<HTMLInputElement>(null);
  const found = useRef<HTMLDivElement>(null);
  const [recent, setRecent] = useState(() => recentSearches(userId));
  // Once covers pass behind the search box it turns to frosted glass, and the top of the page fades out.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const look = () => setScrolled(scrollY > 40);
    look();
    addEventListener('scroll', look, { passive: true });
    return () => removeEventListener('scroll', look);
  }, []);
  useTitle(q ? `“${q}”` : 'Discover');

  // Pressing Discover, or going back, changes the address without leaving this page.
  const { key } = useLocation();
  const how = useNavigationType();
  useEffect(() => {
    if (how === 'REPLACE') return;
    const next = params.get('q') ?? '';
    setText(next);
    setQ(next);
    // Only a new visit counts, not the address following what is typed.
  }, [key]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = text.trim();
      setQ(next);
      setParams(next ? { q: next } : {}, { replace: true });
    }, 250);
    return () => clearTimeout(timer);
  }, [text, setParams]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const remember = () => { rememberSearch(userId, text); setRecent(recentSearches(userId)); };
  const onArrow = (e: KeyPress<HTMLElement>) => {
    if (!e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const cards = [...(found.current?.querySelectorAll('a') ?? [])];
    const from = e.target as HTMLElement;
    const next = from === input.current ? (e.key === 'ArrowDown' ? cards[0] : undefined) : neighbour(cards, from, e.key);
    if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest' }); } else if (e.key === 'ArrowUp' && from !== input.current) { e.preventDefault(); input.current?.focus(); }
  };

  const results = useQuery({
    queryKey: ['search', q], enabled: q !== '', placeholderData: keepPreviousData, staleTime: 60_000,
    queryFn: ({ signal }) => api<SearchResult>(`/search?${new URLSearchParams({ q, limit: '12' })}`, { signal }),
  });
  const r = q && !results.isError ? results.data : undefined;
  const sections = r ? { artist: <Section key="a" title="Artists" items={r.artists} />, album: <Section key="b" title="Albums" items={r.albums} />, song: <Section key="c" title="Songs" items={r.songs} /> } : null;
  // Whatever kind the best match is comes first.
  const order = (['artist', 'album', 'song'] as const).toSorted((a, b) => Number(b === r?.top?.kind) - Number(a === r?.top?.kind));

  return (
    <>
      <div aria-hidden className="aura pointer-events-none fixed inset-0 -z-10 md:left-60" />
      <h1 className="pt-[max(1.5rem,env(safe-area-inset-top))] text-4xl font-bold md:pt-10">Discover</h1>
      {/* As wide as the page and without an end, so it has no visible edges. */}
      <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-10 h-32 bg-linear-to-b from-gray-900 via-gray-900/60 to-transparent transition-opacity duration-300 md:left-60 ${scrolled ? '' : 'opacity-0'}`} />
      <div className="sticky top-0 z-10 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
        <label className="relative block">
          <span className="sr-only">Search artists, albums, songs and genres</span>
          <Search size={20} className="pointer-events-none absolute z-10 top-1/2 left-4 -translate-y-1/2 text-gray-300" aria-hidden />
          <input ref={input} type="search" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') remember(); else onArrow(e); }} enterKeyHint="search" maxLength={200} autoComplete="off" autoFocus={HAS_KEYBOARD}
            placeholder="Artists, albums, songs or genres" className={`min-h-12 w-full rounded-full border border-transparent pr-4 pl-12 text-base transition-colors duration-300 outline-none focus:border-gray-400 ${scrolled ? 'bg-gray-700/70 shadow-lg shadow-black/30 backdrop-blur-xl placeholder:text-gray-300' : 'bg-white/10 placeholder:text-gray-400'}`} />
        </label>
      </div>
      <div aria-live="polite" className="text-gray-300">
        {q && results.isPending && <p className="pt-16 text-center">Searching…</p>}
        {r && !r.top && !r.genres.length && <p className="pt-16 text-center">Nothing found for “{q}”. Check the spelling, or try just the artist’s name.</p>}
        {r?.partial && <p className="pt-4">Search is busy, so some results are missing.</p>}
      </div>
      {q && results.isError && <div className="mx-auto max-w-md space-y-4 pt-16"><Problem error={results.error} /><button type="button" className="button-quiet w-full" onClick={() => results.refetch()}>Try again</button></div>}
      {!q && !text && recent.length > 0 && (
        <section aria-label="Recent searches" className="mt-4 flex flex-wrap items-center gap-2">
          <History size={20} className="mr-1 text-gray-400" aria-hidden />
          {recent.map((s) => <button key={s} type="button" className="button-quiet max-w-full" onClick={() => setText(s)}><span className="truncate">{s}</span></button>)}
          <button type="button" className="min-h-11 rounded-lg px-3 text-sm text-gray-300 underline-offset-4 hover:underline" onClick={() => { forgetSearches(userId); setRecent([]); input.current?.focus(); }}>Clear<span className="sr-only"> recent searches</span></button>
        </section>
      )}
      {!q && <Discover />}
      {/* Opening a result is what shows that a search was useful. */}
      <div ref={found} onKeyDown={onArrow} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) remember(); }} className={results.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}>{!!r?.genres.length && <section className="mt-6"><h2 className="mb-3 text-xl font-bold tracking-tight md:text-2xl">Genres</h2><GenreLinks genres={r.genres} /></section>}
        {sections && order.map((k) => sections[k])}</div>
    </>
  );
}
