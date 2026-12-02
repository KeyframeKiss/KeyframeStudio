import { useState } from 'react';
import { bridge } from '../bridge/client';
import { toast } from '../state/store';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { ask } from './Dialogs';
import { NumRow, SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { PromptDialog, type PromptState } from './PromptDialog';
import { UNDOABLE, useLiveDrag, type SculptLayer } from './SculptLayers';

export interface SculptMask {
  id: number;
  name: string;
  /** #rrggbb */
  color: string;
  strength: number;
  /** protects */
  on: boolean;
  /** tinted in Studio's view */
  shown: boolean;
  /** the parts it's on */
  parts: string[];
}

/** The colours offered for a mask (new masks take them in turn). */
const SWATCHES = ['#5a8cff', '#50d28c', '#e15cff', '#ffd84a', '#3fd6e0', '#ff5a6e', '#ffffff'];

type ShapeOp = 'clear' | 'fill' | 'invert' | 'pick' | 'unpick' | 'grow' | 'shrink' | 'smooth' | 'sharpen' | 'layer';

/**
 * Character › Sculpt › Masks: areas kept from sculpting. Several masks, each with its colour in Studio's view, a
 * strength and an on switch; the Mask brush paints the picked one. Below: the picked mask's tools.
 */
export function SculptMasks({
  id,
  masks,
  active,
  layers,
  part,
  partName,
  select,
  tint,
  tintAlpha,
  onTint,
  onTintAlpha,
  onState,
}: {
  id: number;
  masks: SculptMask[];
  active: number;
  layers: SculptLayer[];
  /** the part the brush is limited to (or the picked part), if any */
  part: string | null;
  partName: (path: string) => string;
  select: boolean;
  tint: boolean;
  tintAlpha: number;
  onTint: (v: boolean) => void;
  onTintAlpha: (v: number) => void;
  onState: (s: unknown) => void;
}) {
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const lv = useLiveDrag(onState);

  const op = async (args: Record<string, unknown>) => {
    try {
      onState(await bridge.request('shape.mask', { id, ...args }));
    } catch (e) {
      toast(String((e as Error)?.message ?? e), 'error');
    }
  };
  const cur = masks.find((m) => m.id === active) ?? null;
  const shape = (o: ShapeOp, extra?: Record<string, unknown>) => void op({ op: o, ...(cur ? { mask: cur.id } : {}), ...(part ? { path: part } : {}), ...extra });
  const where = part ? partName(part) : cur && cur.parts.length ? `${cur.parts.length} part${cur.parts.length === 1 ? '' : 's'}` : null;
  const empty = !cur || cur.parts.length === 0;
  const color = lv.value('color', cur?.color ?? '#ffffff');
  const sculpted = layers.filter((l) => l.parts > 0);

  return (
    <section className="pe-card sculpt-panel sculpt-masks" aria-label="Masks">
      <div className="sculpt-panel-head">
        <b>Masks</b>
        <Help text="Masked areas can't be sculpted: no brush, move, mirror or clothes-follow touches them (partly masked: partly). Keep several masks, each in its own colour: the lock turns one on or off, the eye shows or hides its tint. Where masks overlap, the strongest wins. The Mask brush paints the picked mask (Shift takes it off). Saved with the sculpting." />
        <span className="spacer" />
        <button className="btn small solid" onClick={() => void op({ op: 'add' })}>
          <Icon name="plus" size={11} /> New mask
        </button>
      </div>
      {masks.length === 0 ? (
        <p className="sculpt-empty">No masks yet: paint with the Mask brush, or press New mask.</p>
      ) : (
        <div className="sculpt-layer-list" role="listbox" aria-label="Masks">
          {masks.map((m) => (
            <div key={m.id} className={`sculpt-layer sculpt-mask ${m.id === active ? 'on' : ''} ${m.on ? '' : 'off'}`} role="option" aria-selected={m.id === active} onClick={() => m.id !== active && void op({ op: 'activate', mask: m.id })}>
              <span className="sculpt-mask-dot" style={{ background: m.color }} aria-hidden />
              <span className="sculpt-layer-name">
                {m.name}
                <small> · {m.parts.length ? `${m.parts.length} part${m.parts.length === 1 ? '' : 's'}` : 'empty'}</small>
              </span>
              {m.strength < 1 && (
                <span className="sculpt-layer-live" title="How firmly it protects">
                  {Math.round(m.strength * 100)}%
                </span>
              )}
              <button
                className={`btn icon ${m.on ? 'on' : ''}`}
                title={m.on ? 'Protecting: click to let sculpting through' : 'Not protecting: click to turn it on'}
                aria-label={m.on ? 'Turn the mask off' : 'Turn the mask on'}
                onClick={(e) => {
                  e.stopPropagation();
                  void op({ op: 'set', mask: m.id, on: !m.on });
                }}
              >
                <Icon name={m.on ? 'lock' : 'unlock'} size={12} />
              </button>
              <button
                className={`btn icon ${m.shown ? 'on' : ''}`}
                title={m.shown ? 'Tinted in Studio’s view: click to hide' : 'Hidden in Studio’s view: click to show'}
                aria-label={m.shown ? 'Hide the tint' : 'Show the tint'}
                onClick={(e) => {
                  e.stopPropagation();
                  void op({ op: 'set', mask: m.id, shown: !m.shown });
                }}
              >
                <Icon name={m.shown ? 'eye' : 'eyeOff'} size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {cur && (
        <div className="sculpt-layer-editor">
          <div className="sculpt-layer-head">
            <b>{cur.name}</b>
            <span className="sub">{where ? `on ${where}` : 'nothing masked yet'}</span>
            <span className="spacer" />
            <button
              className="btn icon solid"
              title="Rename, duplicate, merge, delete"
              aria-label="More for this mask"
              onClick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4 });
              }}
            >
              <Icon name="more" size={12} />
            </button>
          </div>
          <NumRow
            label="Strength"
            help="How firmly this mask protects: 100% keeps sculpting off entirely, 50% lets half of it through."
            value={lv.value('strength', Math.round(cur.strength * 100))}
            min={0}
            max={100}
            step={1}
            digits={0}
            unit="%"
            onChange={(v) => {
              const mask = cur.id;
              lv.step('strength', v, (drag) => bridge.request('shape.mask', { id, op: 'set', mask, strength: v / 100, drag }));
            }}
            onCommit={lv.end}
          />
          <div className="fx-row">
            <label>Colour</label>
            <span className="sculpt-swatches" role="group" aria-label="Colour">
              {SWATCHES.map((c) => (
                <button key={c} className={`sculpt-swatch ${cur.color.toLowerCase() === c ? 'on' : ''}`} style={{ background: c }} title={c} aria-label={`Colour ${c}`} aria-pressed={cur.color.toLowerCase() === c} onClick={() => void op({ op: 'set', mask: cur.id, color: c })} />
              ))}
              <label className="sculpt-swatch custom" title="Any colour" style={SWATCHES.includes(color.toLowerCase()) ? undefined : { background: color }}>
                {/* the picker's moves are one undo step, sent a few times a second; closing it ends the step */}
                <input
                  type="color"
                  value={color}
                  aria-label="Any colour"
                  ref={(el) => {
                    if (el) el.onchange = () => lv.end();
                  }}
                  onChange={(e) => {
                    const mask = cur.id;
                    const c = e.target.value;
                    lv.step('color', c, (drag) => bridge.request('shape.mask', { id, op: 'set', mask, color: c, drag }), 50);
                  }}
                  onBlur={lv.end}
                />
              </label>
            </span>
            <span className="fx-tools" />
          </div>

          <div className="sculpt-mask-tools">
            <h4>
              Shape it
              <Help text={`Grow and shrink widen or narrow it by a ring of points; smooth softens its edge, sharpen firms it up. Fill masks the whole part, Invert swaps masked and free. ${part ? `These work on ${partName(part)}.` : 'With no part picked, these work on every part the mask is on; Fill and Invert need a part (click one on the left).'}`} />
            </h4>
            <div className="sculpt-switches">
              <button className="btn small solid" disabled={empty} onClick={() => shape('grow')}>
                Grow
              </button>
              <button className="btn small solid" disabled={empty} onClick={() => shape('shrink')}>
                Shrink
              </button>
              <button className="btn small solid" disabled={empty} onClick={() => shape('smooth')}>
                Smooth
              </button>
              <button className="btn small solid" disabled={empty} onClick={() => shape('sharpen')}>
                Sharpen
              </button>
            </div>
            <div className="sculpt-switches">
              <button className="btn small solid" disabled={!part} title={part ? `Mask all of ${partName(part)}` : 'Pick a part first'} onClick={() => shape('fill')}>
                Fill
              </button>
              <button className="btn small solid" disabled={!part} title={part ? 'Masked becomes free, free becomes masked' : 'Pick a part first'} onClick={() => shape('invert')}>
                Invert
              </button>
              <button className="btn small solid" disabled={empty} title={part ? `Clear it on ${partName(part)}` : 'Clear it everywhere'} onClick={() => shape('clear')}>
                Clear
              </button>
            </div>
            <h4>
              Make it from
              <Help text="The pick: mask the points picked in Select mode, or everything but them (only the pick stays free). A sculpt layer: mask where that layer moved things, to keep a finished fix safe while you work around it." />
            </h4>
            <div className="sculpt-switches">
              <button className="btn small solid" disabled={!select} title={select ? 'Mask the picked points' : 'In Select mode: mask the picked points'} onClick={() => shape('pick')}>
                The pick
              </button>
              <button className="btn small solid" disabled={!select} title={select ? 'Mask everything but the picked points' : 'In Select mode: mask everything but the picked points'} onClick={() => shape('unpick')}>
                All but the pick
              </button>
              <select
                className="input sculpt-kind"
                aria-label="Mask where a sculpt layer moved things"
                value=""
                disabled={!sculpted.length}
                onChange={(e) => e.target.value && shape('layer', { layer: Number(e.target.value), path: undefined })}
              >
                <option value="">{sculpted.length ? 'A sculpt layer…' : 'No sculpt layers yet'}</option>
                {sculpted.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="sculpt-group sculpt-mask-view">
        <SwitchCard on={tint} label="Tint masks" help="Masked areas tinted in their masks’ colours in Studio’s view while sculpting is on, on every part. Never in renders or stills." onChange={onTint} />
        {tint && <NumRow label="Tint strength" help="How strongly masked areas are tinted in Studio's view." value={Math.round(tintAlpha * 100)} min={5} max={100} step={1} digits={0} unit="%" onChange={(v) => onTintAlpha(v / 100)} />}
      </div>

      {menu && cur && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { header: true, label: cur.name },
            { label: 'Rename…', action: () => setPrompt({ title: 'Rename the mask', value: cur.name, placeholder: 'Face', ok: (v) => v.trim() && void op({ op: 'rename', mask: cur.id, name: v.trim() }) }) },
            { label: 'Duplicate', action: () => void op({ op: 'duplicate', mask: cur.id }) },
            ...(masks.length > 1
              ? ([{ sep: true }, { header: true, label: 'Merge into' }, ...masks.filter((m) => m.id !== cur.id).map((m) => ({ label: m.name, action: () => void op({ op: 'merge', mask: cur.id, into: m.id }) }))] as MenuItem[])
              : []),
            { sep: true },
            {
              label: 'Delete',
              danger: true,
              action: async () => {
                if (await ask(`Delete the mask “${cur.name}”?\n\n${UNDOABLE}`)) void op({ op: 'delete', mask: cur.id });
              },
            },
          ]}
        />
      )}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </section>
  );
}
