import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

type Edges = { left: number; right: number; way: 'left' | 'right' | null };

// Both edges leave at once, so it feels quick. The one behind is a touch slower, for a hint of stretch, and overshoots a little, which squeezes it into place.
const FRONT = '220ms cubic-bezier(0.25, 0.8, 0.3, 1)';
const BEHIND = '280ms cubic-bezier(0.25, 0.7, 0.3, 1.06)';

/** A row of tabs with one highlight that slides between them. It has to stay on the page while the tab changes. */
export function Tabs({ label, tabs, replace = false }: { label: string; tabs: { to: string; label: string; on: boolean }[]; replace?: boolean }) {
  const scroller = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edges | null>(null);
  const active = tabs.findIndex((t) => t.on);

  const measure = (): Omit<Edges, 'way'> | null => {
    const tab = bar.current?.querySelectorAll('a')[active];
    return tab ? { left: tab.offsetLeft, right: bar.current!.clientWidth - tab.offsetLeft - tab.offsetWidth } : null;
  };
  useLayoutEffect(() => {
    const next = measure();
    setEdges((old) => next && { ...next, way: !old || old.left === next.left ? null : next.left > old.left ? 'right' : 'left' });
  }, [active]);
  // A label can change its width, such as when a number is added. The highlight then just fits it.
  useEffect(() => {
    const sizes = new ResizeObserver(() => {
      const next = measure();
      setEdges((old) => (next && old && (old.left !== next.left || old.right !== next.right) ? { ...next, way: null } : old));
    });
    for (const el of [bar.current!, ...bar.current!.querySelectorAll('a')]) sizes.observe(el);
    return () => sizes.disconnect();
  }, [active, tabs.length]);
  // On a phone the row can be wider than the screen.
  const shown = useRef(false);
  useEffect(() => {
    const box = scroller.current!;
    const tab = bar.current!.querySelectorAll('a')[active];
    if (tab) box.scrollTo({ left: tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2, behavior: shown.current && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
    shown.current = true;
  }, [active]);

  return (
    <nav ref={scroller} aria-label={label} className="no-scrollbar -mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
      <div ref={bar} className="relative inline-flex rounded-full bg-white/5 p-1">
        {edges && (
          <span aria-hidden className="absolute inset-y-1" style={{ left: edges.left, right: edges.right, transition: edges.way ? `left ${edges.way === 'left' ? FRONT : BEHIND}, right ${edges.way === 'right' ? FRONT : BEHIND}` : 'none' }}>
            {/* A new key starts the movement again for each tab. */}
            <span key={active} className={`block size-full rounded-full bg-white/15 ${edges.way ? 'animate-squeeze' : ''}`} />
          </span>
        )}
        {tabs.map((t) => (
          <Link key={t.to} to={t.to} replace={replace} aria-current={t.on ? 'page' : undefined}
            className={`relative inline-flex min-h-10 shrink-0 items-center rounded-full px-4 font-medium whitespace-nowrap transition-colors duration-300 -outline-offset-2 ${t.on ? 'text-white' : 'text-gray-300 hover:text-white'}`}>{t.label}</Link>
        ))}
      </div>
    </nav>
  );
}
