import type { QueryClient } from '@tanstack/react-query';
import { CircleAlert, Ellipsis, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import type { LidarrChoice, RequestOptions } from './api.ts';

/** Names the browser tab after the page, which also tells screen reader users where they are. */
export function useTitle(title: string | undefined) {
  useEffect(() => { document.title = title ? `${title} · Encorr` : 'Encorr'; return () => { document.title = 'Encorr'; }; }, [title]);
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <input id={id} className="field" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-gray-400">{hint}</p>}
    </div>
  );
}

export function Problem({ error }: { error: Error | null }) {
  if (!error) return null;
  return <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-500/15 p-3 text-left text-red-100"><CircleAlert size={20} className="mt-0.5 shrink-0" aria-hidden />{error.message}</p>;
}

export function Select({ label, hint, value, onChange, options }: { label: string; hint?: string | undefined; value: string | number; onChange: (value: string) => void; options: readonly (readonly [string | number, string])[] }) {
  const id = useId();
  const known = options.some(([v]) => v === value);
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <select id={id} className="field" value={known ? value : ''} onChange={(e) => onChange(e.target.value)} required aria-describedby={hint ? `${id}-hint` : undefined}>
        {!known && <option value="" disabled>Choose one</option>}
        {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-gray-400">{hint}</p>}
    </div>
  );
}

export function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2">
      <span className="min-w-0"><span className="wrap-anywhere">{label}</span>{hint && <span className="block text-sm text-gray-400">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="switch" />
    </label>
  );
}

/** Something that can be connected. Folded, so a page of them stays short. */
export function Service({ title, on, intro, open = false, children }: { title: string; on: boolean; intro: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="rounded-2xl bg-gray-800">
      <summary className="flex min-h-18 items-center gap-4 rounded-2xl px-5 py-3 transition-colors hover:bg-white/5">
        <span className="min-w-0 flex-1"><h2 className="font-semibold">{title}</h2><span className="block text-sm text-gray-400">{intro}</span></span>
        <span className={`flex shrink-0 items-center gap-2 text-sm ${on ? 'text-gray-100' : 'text-gray-400'}`}>{on && <span aria-hidden className="size-2 rounded-full bg-green-400" />}{on ? 'On' : 'Off'}</span>
      </summary>
      <div className="px-5 pt-2 pb-5">{children}</div>
    </details>
  );
}

export function PageState({ error, retry, loading = 'Loading…' }: { error: Error | null; retry: () => void; loading?: string }) {
  if (!error) return <p role="status" className="pt-24 text-center text-gray-300">{loading}</p>;
  return <div className="mx-auto max-w-md space-y-4 pt-16"><Problem error={error} /><button type="button" className="button-quiet w-full" onClick={retry}>Try again</button></div>;
}

/** After anything that changes requests, everything that shows their state is out of date. */
export const refreshRequests = (client: QueryClient) => Promise.all(['for-you', 'similar', 'news', 'import', 'requests', 'my-requests', 'album', 'artist', 'search'].map((k) => client.invalidateQueries({ queryKey: [k] })));

/** A dialog on computers and a sheet at the bottom on phones. `children` gets a function that closes it. */
export function Sheet({ label, title, detail, image, onClose, children }: { label: string; title: string; detail?: string; image?: ReactNode; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  // Slides away first. Nothing depends on the movement ending, because people can switch movement off.
  const close = () => {
    const d = dialog.current;
    if (!d || 'closing' in d.dataset) return;
    d.dataset.closing = '';
    setTimeout(() => d.close(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
  };
  return (
    <dialog ref={dialog} onClose={onClose} onCancel={(e) => { e.preventDefault(); close(); }} onMouseDown={(e) => { if (e.target === dialog.current) close(); }} aria-labelledby={id}
      className="sheet fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-gray-800 text-left text-gray-100 shadow-2xl sm:inset-0 sm:m-auto sm:h-fit sm:max-w-lg sm:rounded-3xl">
      <div className="space-y-5 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <header className="flex items-start gap-4">
          {image}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-400">{label}</p>
            <h2 id={id} className="text-xl font-bold wrap-anywhere">{title}</h2>
            {detail && <p className="text-gray-300 wrap-anywhere">{detail}</p>}
          </div>
          <button type="button" onClick={close} className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/15" aria-label="Close"><X size={20} aria-hidden /></button>
        </header>
        {children(close)}
      </div>
    </dialog>
  );
}

export interface MenuItem { label: string; Icon: LucideIcon; onPick: () => void; danger?: boolean }
/** The “…” button for things that are rarely needed. The browser closes it on Escape or a press elsewhere. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });
  const openedAt = useRef(0);
  // It is placed once, so it would be left behind when the page moves. The last bit of an earlier scroll does not count.
  useEffect(() => {
    const hide = () => box.current?.hidePopover();
    const moved = () => { if (Math.abs(scrollY - openedAt.current) > 8) hide(); };
    addEventListener('scroll', moved, { passive: true });
    addEventListener('resize', hide);
    return () => { removeEventListener('scroll', moved); removeEventListener('resize', hide); };
  }, []);
  if (!items.length) return null;
  return (
    <>
      <button type="button" popoverTarget={id} aria-label={label} title="More" className="grid size-11 shrink-0 place-items-center rounded-full text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openedAt.current = scrollY;
          const right = document.documentElement.clientWidth - r.right;
          setPlace(r.bottom + 48 * items.length + 90 > innerHeight ? { bottom: innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
        }}><Ellipsis size={20} aria-hidden /></button>
      <div ref={box} id={id} popover="auto" style={{ ...place, left: 'auto' }} className="fixed m-0 min-w-56 rounded-2xl bg-gray-700 p-1.5 text-gray-100 shadow-2xl shadow-black/50 open:animate-appear">
        {items.map(({ label: text, Icon, onPick, danger }) => (
          <button key={text} type="button" popoverTarget={id} popoverTargetAction="hide" onClick={onPick} className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-medium transition-colors hover:bg-white/10 ${danger ? 'text-red-300' : ''}`}><Icon size={18} aria-hidden />{text}</button>
        ))}
      </div>
    </>
  );
}

/** Profile and folder choices. With `inherit`, each can also be left as it is somewhere else, such as the person's group. */
export function LidarrFields({ options, value, onChange, inherit }: { options: RequestOptions; value: LidarrChoice; onChange: (value: LidarrChoice) => void; inherit?: { label: string; from?: LidarrChoice } }) {
  const set = <K extends keyof LidarrChoice>(key: K, v: LidarrChoice[K] | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[key]; else next[key] = v;
    onChange(next);
  };
  const d = { ...options.defaults, ...inherit?.from };
  const usual = (name: string | undefined): [string, string][] => (inherit ? [['usual', `${inherit.label}${name ? ` (${name})` : ''}`]] : []);
  const pick = (v: string) => (v === 'usual' ? undefined : v);
  const number = (v: string) => (v === 'usual' ? undefined : Number(v));
  const start = <T,>(v: T | undefined, fallback: T) => v ?? (inherit ? 'usual' : fallback);
  return (
    <>
      <Select label="Quality profile" value={start<string | number>(value.qualityProfileId, d.qualityProfileId)} onChange={(v) => set('qualityProfileId', number(v))}
        options={[...usual(options.qualityProfiles.find((p) => p.id === d.qualityProfileId)?.name), ...options.qualityProfiles.map((p) => [p.id, p.name] as const)]} />
      <Select label="Metadata profile" value={start<string | number>(value.metadataProfileId, d.metadataProfileId)} onChange={(v) => set('metadataProfileId', number(v))}
        options={[...usual(options.metadataProfiles.find((p) => p.id === d.metadataProfileId)?.name), ...options.metadataProfiles.map((p) => [p.id, p.name] as const)]} />
      <Select label="Folder" value={start(value.rootFolder, d.rootFolder)} onChange={(v) => set('rootFolder', pick(v))}
        options={[...usual(options.rootFolders.find((f) => f.path === d.rootFolder)?.name), ...options.rootFolders.map((f) => [f.path, f.name] as const)]} />
    </>
  );
}
