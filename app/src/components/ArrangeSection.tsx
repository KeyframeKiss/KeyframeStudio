import { useState } from 'react';
import { alignTo, copyTransform, pasteTransform, spaceOut, useCopied, type Part } from '../lib/arrange';
import { Help } from './Help';
import { Icon } from './Icon';
import { NumberField } from './TopBar';

const AXES = [
  { name: 'X', color: 'var(--axis-x)', sides: ['Low X sides', 'Middles', 'High X sides'] },
  { name: 'Y', color: 'var(--axis-y)', sides: ['Bottoms', 'Middles', 'Tops'] },
  { name: 'Z', color: 'var(--axis-z)', sides: ['Low Z sides', 'Middles', 'High Z sides'] },
];
const TO = [
  ['min', 'alignMin'],
  ['mid', 'alignMid'],
  ['max', 'alignMax'],
] as const;

const metres = (s: string) => {
  const n = Number(s.replace(',', '.').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Several objects: line them up with the first, space them out. */
export function ArrangeSection({ ids, onDone }: { ids: number[]; onDone: () => void }) {
  const [gap, setGap] = useState(0);
  return (
    <div className="section">
      <h3>
        Arrange
        <Help text="The first object you selected stays put; the others line up with it." />
      </h3>
      <div className="arr-axes">
        {AXES.map((a, axis) => (
          <div key={a.name} className="arr-axis" role="group" aria-label={`Align ${a.name}`}>
            <b style={{ color: a.color }}>{a.name}</b>
            {TO.map(([to, icon], i) => (
              <button key={to} className={`btn icon ${axis === 1 ? 'upright' : ''}`} title={a.sides[i]} aria-label={`${a.name}: ${a.sides[i]}`} onClick={() => void alignTo(ids, axis, to).then(onDone)}>
                <Icon name={icon} size={14} />
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="arr-row">
        <button className="btn solid" disabled={ids.length < 3} onClick={async () => (await spaceOut(ids), onDone())}>
          Space evenly
        </button>
        <span className="spacer" />
        <NumberField value={gap} step={0.01} min={-100} max={100} width={66} title="Gap" format={(v) => `${+v.toFixed(3)} m`} parse={metres} onCommit={setGap} />
        <button className="btn solid" onClick={async () => (await spaceOut(ids, gap), onDone())}>
          Set gap
        </button>
      </div>
    </div>
  );
}

/** Copy an object's place, turn and size, and paste any of them onto the selected ones. */
export function CopyPaste({ id, ids, tr, onDone }: { id: number; ids: number[]; tr: { canPos: boolean; canRot: boolean; canScale: boolean }; onDone: () => void }) {
  const copied = useCopied((s) => s.copied);
  const paste = (parts: Part[]) => void pasteTransform(ids, parts).then(onDone);
  const multi = ids.length > 1;
  const parts: [Part, string, boolean][] = [
    ['pos', 'Position', multi || tr.canPos],
    ['rot', 'Rotation', multi || tr.canRot],
    ['scale', 'Scale', multi || tr.canScale],
  ];
  return (
    <div className="arr-row">
      <button className="btn solid" onClick={() => void copyTransform(id)}>
        Copy
      </button>
      {copied && (
        <>
          <span className="arr-from" title={copied.name}>
            Paste
          </span>
          {parts.map(([p, label, can]) => (
            <button key={p} className="btn solid" disabled={!can || !copied[p]} onClick={() => paste([p])}>
              {label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}
