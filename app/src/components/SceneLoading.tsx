import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';

/** After this long the overlay offers a way out, in case Studio never says the scene is in. */
const OFFER_AFTER_S = 30;

/**
 * While a scene is being opened (from here, Studio's own Load screen or a recovery backup), the whole window
 * waits: nothing can be clicked or typed until the scene is in, so no edit lands on the scene that's going away
 * or on one half loaded.
 */
export function SceneLoading() {
  const busy = useStore((s) => s.sceneBusy);
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<number | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const holding = !!busy && dismissed !== busy.since;

  useEffect(() => {
    if (!holding) return;
    // nothing keeps typing into a field behind the overlay, and no shortcut reaches the app
    (document.activeElement as HTMLElement | null)?.blur?.();
    card.current?.focus();
    const swallow = (e: KeyboardEvent) => {
      // the overlay's own button still works from the keyboard (Tab goes to it); nothing else gets through
      const onButton = !!(e.target as HTMLElement | null)?.closest?.('.scene-loading button');
      if (onButton && (e.key === 'Enter' || e.key === ' ')) return;
      if (e.key === 'Tab' && e.type === 'keydown') card.current?.querySelector('button')?.focus();
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const tick = window.setInterval(() => setNow(Date.now()), 500);
    for (const t of ['keydown', 'keyup', 'keypress'] as const) window.addEventListener(t, swallow, true);
    return () => {
      window.clearInterval(tick);
      for (const t of ['keydown', 'keyup', 'keypress'] as const) window.removeEventListener(t, swallow, true);
    };
  }, [holding]);

  if (!holding || !busy) return null;
  const secs = Math.max(0, Math.floor((now - busy.since) / 1000));
  return (
    <div className="overlay scene-loading" onContextMenu={(e) => e.preventDefault()}>
      <div className="scene-loading-card" ref={card} tabIndex={-1} role="alertdialog" aria-busy="true" aria-labelledby="scene-loading-title">
        <span className="scene-loading-spin" aria-hidden="true" />
        <b id="scene-loading-title" className="scene-loading-title">Loading {busy.name ?? 'scene'}…</b>
        {secs >= OFFER_AFTER_S && (
          <button className="btn solid" onClick={() => setDismissed(busy.since)}>
            Skip
          </button>
        )}
      </div>
    </div>
  );
}
