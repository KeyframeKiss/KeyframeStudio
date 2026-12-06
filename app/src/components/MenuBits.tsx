import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { Popover } from './Shell';

/** A menu row that turns something on or off: a tick when on, the row lights up on hover. */
export function CheckRow({ on, label, hint, onChange, disabled, className = '' }: { on: boolean; label: ReactNode; hint?: string; onChange: (on: boolean) => void; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className={`menu-item check-row ${className}`} title={hint} disabled={disabled} onClick={() => onChange(!on)}>
      <span className="check-row-tick">{on ? <Icon name="check" size={13} /> : null}</span>
      {label}
    </button>
  );
}

/** An icon toggle with its own options menu (▾) right beside it. */
export function SplitMenu({ toggle, title, width = 280, children }: { toggle: ReactNode; title: string; width?: number; children: ReactNode | ((close: () => void) => ReactNode) }) {
  return (
    <div className="split-btn vc-split">
      {toggle}
      <Popover
        align="right"
        width={width}
        trigger={(open, flip) => (
          <button className={`btn icon split-btn-more vc-more ${open ? 'on' : ''}`} title={title} aria-label={title} onClick={flip}>
            <Icon name="chevronDown" size={10} />
          </button>
        )}
      >
        {children}
      </Popover>
    </div>
  );
}
