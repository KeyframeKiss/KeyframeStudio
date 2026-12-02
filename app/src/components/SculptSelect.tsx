import { useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { toast } from '../state/store';
import { DragNumber } from './DragNumber';
import { NumRow } from './EditorBits';
import { Help } from './Help';

interface Selection {
  path: string | null;
  count: number;
  faces?: number;
  pick?: 'points' | 'faces';
}

const AXES = ['X', 'Y', 'Z'];
const AXIS_COLORS = ['var(--axis-x)', 'var(--axis-y)', 'var(--axis-z)'];

/**
 * Sculpt's Tool panel in Select mode: what's picked (points or faces) and the pick tools, the soft falloff, then moving
 * the pick by numbers (Move / Turn / Scale, each drag one undo step) and hiding faces.
 */
export function SculptSelect({
  id,
  soft,
  pick,
  partName,
  onSoft,
  onPick,
}: {
  id: number;
  soft: number;
  pick: 'points' | 'faces';
  partName: (path: string) => string;
  onSoft: (v: number) => void;
  onPick: (p: 'points' | 'faces') => void;
}) {
  const [sel, setSel] = useState<Selection>({ path: null, count: 0 });
  // what a drag has moved so far (back to 0 when it ends)
  const [move, setMove] = useState([0, 0, 0]);
  const [turn, setTurn] = useState([0, 0, 0]);
  const [scale, setScale] = useState(100);
  const drag = useRef<string | null>(null);

  useEffect(() => {
    bridge.request<{ selection: Selection }>('shape.state', { id }).then((s) => s.selection && setSel(s.selection), () => {});
    return bridge.on('shape.selection', (d) => setSel(d as Selection));
  }, [id]);

  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const select = (op: string) => bridge.request<Selection>('shape.select', { id, op, ...(sel.path ? { path: sel.path } : {}) }).then(setSel, fail);
  const send = (args: Record<string, unknown>, end: boolean) => {
    if (!drag.current) drag.current = `sel-${Date.now()}`;
    bridge.request('shape.transform', { id, ...args, drag: drag.current, end }).catch(fail);
    if (end) drag.current = null;
  };
  /**
   * The end of a drag (or a typed value): a drag that moved is closed even if it's back where it began (the bridge holds
   * it open until then); a typed value that changes nothing sends nothing, so no empty undo step.
   */
  const finish = (args: Record<string, unknown>, nothing: boolean) => {
    if (!drag.current && nothing) return;
    send(args, true);
  };
  const faces = pick === 'faces';
  const none = faces ? !sel.faces : sel.count === 0;
  const what = none
    ? 'Nothing picked'
    : faces
      ? `${(sel.faces ?? 0).toLocaleString()} faces of ${sel.path ? partName(sel.path) : 'a part'}`
      : `${sel.count.toLocaleString()} points of ${sel.path ? partName(sel.path) : 'a part'}`;

  return (
    <>
      <div className="sculpt-group">
        <h4>
          Pick
          <Help text="In Studio's view: click a point (or a face) to pick it, Shift adds, Ctrl takes away; drag on the character or Shift-drag anywhere for a box (only the side facing you). = and − grow and shrink the pick. Picked faces are tinted; their points are what moves." />
          <span className="sculpt-chip">{what}</span>
        </h4>
        <div className="seg sculpt-pick-kind" role="group" aria-label="Pick">
          <button className={!faces ? 'on' : ''} onClick={() => onPick('points')}>
            Points
          </button>
          <button className={faces ? 'on' : ''} onClick={() => onPick('faces')}>
            Faces
          </button>
        </div>
        <div className="sculpt-switches">
          <button className="btn small solid" disabled={!sel.path} onClick={() => void select('all')}>
            All
          </button>
          <button className="btn small solid" disabled={none} onClick={() => void select('none')}>
            None
          </button>
          <button className="btn small solid" disabled={!sel.path} onClick={() => void select('invert')}>
            Invert
          </button>
          <button className="btn small solid" disabled={none} onClick={() => void select('grow')} title="Grow (=)">
            Grow
          </button>
          <button className="btn small solid" disabled={none} onClick={() => void select('shrink')} title="Shrink (−)">
            Shrink
          </button>
        </div>
        <NumRow label="Soft" help="A move spreads out around the pick this far, fading by the falloff below." value={soft} min={0} max={0.3} step={0.005} digits={3} limit={[0, 0.5]} onChange={onSoft} />
      </div>

      <div className="sculpt-group">
        <h4>
          Move the pick
          <Help text="Drag a number (or type one) to move, turn or scale the pick, each drag one undo step. In Studio's view the arrows move along X / Y / Z, the square moves freely. Moves go into the active layer, mirrored when Mirror is on; masked points stay put." />
        </h4>
        {[
          { label: 'Move', vals: move, setVals: setMove, step: 0.001, digits: 3, args: (v: number[]) => ({ move: v }) },
          { label: 'Turn', vals: turn, setVals: setTurn, step: 0.5, digits: 1, args: (v: number[]) => ({ turn: { axis: Math.max(0, v.findIndex((x) => x !== 0)), angle: v.find((x) => x !== 0) ?? 0 } }) },
        ].map((row) => (
          <div key={row.label} className="fx-row">
            <label>{row.label}</label>
            <span className="pe-xyz">
              {[0, 1, 2].map((k) => (
                <DragNumber
                  key={k}
                  label={AXES[k]}
                  color={AXIS_COLORS[k]}
                  value={row.vals[k]}
                  step={row.step}
                  digits={row.digits}
                  disabled={none}
                  onPreview={(v) => {
                    const next = [0, 0, 0];
                    next[k] = v;
                    row.setVals(next);
                    send(row.args(next), false);
                  }}
                  onCommit={(v) => {
                    const next = [0, 0, 0];
                    next[k] = v;
                    finish(row.args(next), v === 0);
                    row.setVals([0, 0, 0]);
                  }}
                />
              ))}
            </span>
            <span className="fx-tools" />
          </div>
        ))}
        <NumRow
          label="Scale"
          value={scale}
          min={50}
          max={150}
          step={1}
          digits={0}
          unit="%"
          onChange={(v) => {
            setScale(v);
            if (!none) send({ scale: v / 100 }, false);
          }}
          onCommit={(v) => {
            if (!none) finish({ scale: v / 100 }, v === 100);
            setScale(100);
          }}
        />
        <div className="sculpt-switches">
          <button
            className="btn small solid"
            disabled={none}
            onClick={() => bridge.request('shape.faces', { id, op: 'hide' }).catch(fail)}
            title={faces ? 'Hide the picked faces (saved; Show all faces brings them back)' : 'Hide the faces wholly inside the pick (saved; Show all faces brings them back)'}
          >
            Hide faces
          </button>
          <button className="btn small solid" disabled={!sel.path} onClick={() => bridge.request('shape.faces', { id, op: 'show' }).catch(fail)}>
            Show all faces
          </button>
        </div>
      </div>
    </>
  );
}
