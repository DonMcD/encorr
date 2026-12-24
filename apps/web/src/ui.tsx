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
