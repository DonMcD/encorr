import { LoaderCircle, Pause, Play } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';

type State = { id: number; phase: 'loading' | 'playing' | 'failed' } | null;

// One player for the whole app, so two clips can never play at once.
const audio = new Audio();
audio.preload = 'none';
let state: State = null;
const listeners = new Set<() => void>();
const set = (next: State) => { state = next; listeners.forEach((l) => l()); };
const phase = (p: 'loading' | 'playing' | 'failed') => () => { if (state) set({ id: state.id, phase: p }); };
audio.addEventListener('playing', phase('playing'));
audio.addEventListener('waiting', phase('loading'));
audio.addEventListener('ended', () => set(null));
// Headphones and lock screens can pause it as well.
audio.addEventListener('pause', () => { if (state?.phase === 'playing') set(null); });
audio.addEventListener('error', phase('failed'));

function stop() { set(null); audio.pause(); }
function play(id: number) {
  audio.pause();
  set({ id, phase: 'loading' });
  audio.src = `/api/previews/${id}`;
  // Pressing another song cuts this one off, which is not a failure.
  audio.play().catch((e: Error) => { if (e.name !== 'AbortError' && state?.id === id) set({ id, phase: 'failed' }); });
}

function usePreview(id: number) {
  const now = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => (state?.id === id ? state.phase : null));
  // Leaving the page, or a new search, takes the button away and the sound with it.
  useEffect(() => () => { if (state?.id === id) stop(); }, [id]);
  const on = now === 'loading' || now === 'playing';
  return { now, on, Icon: now === 'loading' ? LoaderCircle : on ? Pause : Play, press: () => (on ? stop() : play(id)) };
}
const Failed = () => <span role="status" className="sr-only">This clip could not be played.</span>;
const say = (on: boolean, title: string) => (on ? `Stop ${title}` : `Listen to a clip of ${title}`);

/** A song on an album page. The whole row plays its clip. */
export function SongRow({ id, title, number, time, playable }: { id: number; title: string; number: number; time: string; playable: boolean }) {
  const { now, on, Icon, press } = usePreview(id);
  const inside = (
    <>
      <span className="w-6 shrink-0 text-right text-sm text-gray-400 tabular-nums">{number}</span>
      <span className={`min-w-0 flex-1 wrap-anywhere ${on ? 'font-medium text-brand-light' : ''}`}>{title}{now === 'failed' && <span className="block text-sm text-red-300">This clip could not be played. Press to try again.</span>}</span>
      <span className="text-sm text-gray-400 tabular-nums">{time}</span>
      {playable ? <Icon size={18} fill={now === 'loading' ? 'none' : 'currentColor'} className={`shrink-0 transition-colors ${now === 'loading' ? 'animate-spin text-brand-light' : on ? 'text-brand-light' : 'text-gray-500 group-hover:text-white'}`} aria-hidden /> : <span className="w-[18px] shrink-0" />}
    </>
  );
  const row = 'flex min-h-13 w-full items-center gap-4 rounded-xl px-3 py-2 text-left';
  if (!playable) return <div className={row}>{inside}</div>;
  return <button type="button" onClick={press} aria-label={`${say(on, title)}, ${time}`} className={`group ${row} transition-colors hover:bg-white/8 ${on ? 'bg-white/8' : ''}`}>{inside}</button>;
}

export function PreviewButton({ id, title, cover }: { id: number; title: string; cover?: boolean }) {
  const { now, on, Icon, press } = usePreview(id);
  return (
    <>
      <button type="button" onClick={press} aria-label={say(on, title)} title={now === 'failed' ? 'This clip could not be played. Press to try again.' : on ? 'Stop' : 'Listen to a clip'}
        className={`grid size-11 shrink-0 place-items-center rounded-full transition-colors ${cover ? 'bg-gray-950/80 text-white backdrop-blur-md hover:bg-gray-950' : 'text-gray-300 hover:bg-gray-800 hover:text-white'} ${now === 'playing' ? 'text-brand-light' : now === 'failed' ? 'text-red-300' : ''}`}>
        <Icon size={20} className={now === 'loading' ? 'animate-spin' : ''} aria-hidden />
      </button>
      {now === 'failed' && <Failed />}
    </>
  );
}
