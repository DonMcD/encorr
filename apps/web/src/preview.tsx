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

export function PreviewButton({ id, title, cover }: { id: number; title: string; cover?: boolean }) {
  const now = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => (state?.id === id ? state.phase : null));
  // Leaving the page, or a new search, takes the button away and the sound with it.
  useEffect(() => () => { if (state?.id === id) stop(); }, [id]);
  const on = now === 'loading' || now === 'playing';
  const Icon = now === 'loading' ? LoaderCircle : on ? Pause : Play;
  return (
    <>
      <button type="button" onClick={() => (on ? stop() : play(id))} aria-label={on ? `Stop ${title}` : `Listen to a clip of ${title}`} title={now === 'failed' ? 'This clip could not be played. Press to try again.' : on ? 'Stop' : 'Listen to a clip'}
        className={`grid size-11 shrink-0 place-items-center rounded-full transition-colors ${cover ? 'bg-gray-950/80 text-white backdrop-blur-md hover:bg-gray-950' : 'text-gray-300 hover:bg-gray-800 hover:text-white'} ${now === 'playing' ? 'text-brand-light' : now === 'failed' ? 'text-red-300' : ''}`}>
        <Icon size={20} className={now === 'loading' ? 'animate-spin' : ''} aria-hidden />
      </button>
      {now === 'failed' && <span role="status" className="sr-only">This clip could not be played.</span>}
    </>
  );
}
