import { CircleAlert } from 'lucide-react';
import { useId, type InputHTMLAttributes } from 'react';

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
  return <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-red-100"><CircleAlert size={20} className="mt-0.5 shrink-0" aria-hidden />{error.message}</p>;
}

export function Select({ label, hint, value, onChange, options }: { label: string; hint?: string | undefined; value: string | number; onChange: (value: string) => void; options: (readonly [string | number, string])[] }) {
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
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-4 accent-indigo-500" />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-sm text-gray-400">{hint}</span>}</span>
    </label>
  );
}

export function PageState({ error, retry }: { error: Error | null; retry: () => void }) {
  if (!error) return <p className="pt-24 text-center text-gray-300">Loading…</p>;
  return <div className="mx-auto max-w-md space-y-4 pt-16"><Problem error={error} /><button type="button" className="button-quiet w-full" onClick={retry}>Try again</button></div>;
}
