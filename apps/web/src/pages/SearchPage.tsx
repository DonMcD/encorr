import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, type SearchItem, type SearchResult } from '../api.ts';
import { GRID, MusicCard, TYPES } from '../components.tsx';
import { Problem } from '../ui.tsx';
import { Discover } from './Discover.tsx';

const detail = (i: SearchItem) =>
  i.kind === 'artist' ? 'Artist' : i.kind === 'song' ? `${i.artist} · on ${i.albumTitle}` : `${i.artist} · ${TYPES[i.type] ?? 'Album'}`;

function Section({ title, items }: { title: string; items: SearchItem[] }) {
  if (!items.length) return null;
  return <section className="mt-8"><h2 className="mb-4 text-xl font-bold">{title}</h2><ul className={GRID}>{items.map((i) => <MusicCard key={i.id} to={i.kind === 'artist' ? `/artist/${i.id}` : `/album/${i.albumId}`} title={i.title} detail={detail(i)} image={i.image} round={i.kind === 'artist'} status={i.status} />)}</ul></section>;
}

/** Opening the keyboard at once would hide the page on a phone. */
const HAS_KEYBOARD = matchMedia('(pointer: fine)').matches;

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(text.trim());
  const input = useRef<HTMLInputElement>(null);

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
      <div className="sticky top-0 z-10 -mx-4 bg-gray-900/95 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur md:-mx-8 md:px-8">
        <h1 className="sr-only">Search music</h1>
        <label className="relative block">
          <span className="sr-only">Search artists, albums and songs</span>
          <Search size={20} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input ref={input} type="search" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} autoComplete="off" autoFocus={HAS_KEYBOARD}
            placeholder="Search artists, albums and songs" className="min-h-12 w-full rounded-full border border-gray-600 bg-gray-800 pr-4 pl-12 text-base placeholder:text-gray-400" />
        </label>
      </div>
      <div aria-live="polite" className="text-gray-300">
        {q && results.isPending && <p className="pt-16 text-center">Searching…</p>}
        {r && !r.top && <p className="pt-16 text-center">Nothing found for “{q}”. Check the spelling, or try just the artist’s name.</p>}
        {r?.partial && <p className="pt-4">Search is busy, so some results are missing.</p>}
      </div>
      {q && results.isError && <div className="mx-auto max-w-md space-y-4 pt-16"><Problem error={results.error} /><button type="button" className="button-quiet w-full" onClick={() => results.refetch()}>Try again</button></div>}
      {!q && <Discover />}
      <div className={results.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}>{sections && order.map((k) => sections[k])}</div>
    </>
  );
}
