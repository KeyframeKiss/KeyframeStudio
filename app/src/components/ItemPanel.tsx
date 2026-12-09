import { useEffect, useState } from 'react';
import { RangeNumber } from './DragNumber';
import { Help } from './Help';
import { Icon } from './Icon';
import { Popover } from './Shell';
import { Slider } from './CharacterPanel';
import { ColorInput, Switch } from './LookPanel';
import { call, displayName } from '../state/store';
import { pressable } from '../lib/pressable';

type RGBA = [number, number, number, number];
type V2 = [number, number];
interface Place {
  repeat: boolean;
  offset: V2;
  size: V2;
  rot: number;
}
export interface ItemState {
  colors: { index: number; rgba: RGBA; used: boolean; def: RGBA | null; alpha?: boolean }[];
  alpha: number;
  hasAlpha: boolean;
  emissionColor: RGBA;
  emissionPower: number;
  hasEmission: boolean;
  canGlowColor?: boolean;
  canGlowPower?: boolean;
  glowDef?: { rgba: RGBA; power: number };
  fk: boolean;
  hasFk: boolean;
  animeSpeed: number;
  hasAnime: boolean;
  patterns?: (Place & { index: number; name: string; key: number; rgba: RGBA; def?: RGBA; defPlace?: Place })[];
  shadow?: { rgba: RGBA; def: RGBA | null };
  outline?: { rgba: RGBA; width: number; def: RGBA; defWidth: number };
  ignoreLights?: { value: number; def: number };
  jiggle?: { on: boolean; active: boolean };
  panel?: Place & { file: string; rgba: RGBA };
}

/** A change: shown here at once (local), sent to every selected item (patch under `item`). */
export type ItemEdit = (patch: Record<string, unknown>, local?: (it: ItemState) => ItemState) => void;

const COLOR_NAME = (i: number) => (i === 7 ? 'Glass' : `Colour ${i + 1}`);
const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');

/**
 * Everything Studio's item panel has, in one place: a short list of the item's colours (with the pattern on each), one
 * editor for the picked colour, then the surface (opacity, glow, ignoring the lights, outline), a picture panel's
 * picture, and how it moves (animation speed, FK, jiggle). Changes go to every selected item and undo with Ctrl+Z.
 */
export function ItemSection({ id, item, edit }: { id: number; item: ItemState; edit: ItemEdit }) {
  const rows: { key: string; label: string; rgba: RGBA; sub?: string }[] = [
    ...item.colors.filter((c) => c.used).map((c) => ({ key: `c${c.index}`, label: COLOR_NAME(c.index), rgba: c.rgba, sub: item.patterns?.find((p) => p.index === c.index)?.name || undefined })),
    ...(item.shadow ? [{ key: 'shadow', label: 'Shadow tint', rgba: item.shadow.rgba }] : []),
  ];
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setPick(null), [id]);
  const cur = rows.find((r) => r.key === pick) ?? rows[0];
  const surface = item.hasAlpha || item.hasEmission || item.ignoreLights || item.outline;
  const moves = item.hasAnime || item.hasFk || item.jiggle;

  return (
    <>
      {rows.length > 0 && (
        <div className="section">
          <h3>
            Colours
            <Help text="The item's colours and patterns." />
          </h3>
          <div className="item-cols" role="listbox" aria-label="Colours">
            {rows.map((r) => (
              <div key={r.key} {...pressable} role="option" aria-selected={r === cur} className={`item-col ${r === cur ? 'on' : ''}`} onClick={() => setPick(r.key)}>
                <span className="item-swatch" style={{ background: hex(r.rgba) }} />
                <span className="item-col-name">{r.label}</span>
                {r.sub && <span className="item-col-sub">{displayName({ name: r.sub })}</span>}
              </div>
            ))}
          </div>
          {cur && <ColourEditor key={cur.key} which={cur.key} item={item} edit={edit} />}
        </div>
      )}

      {surface && (
        <div className="section">
          <h3>Surface</h3>
          <div className="kv">
            {item.hasAlpha && (
              <>
                <label>Opacity</label>
                <Slider value={item.alpha} min={0} max={1} step={0.01} onChange={(v) => edit({ alpha: v }, (it) => ({ ...it, alpha: v }))} />
              </>
            )}
            {item.hasEmission && item.canGlowColor !== false && (
              <>
                <label>Glow colour</label>
                <WithReset show={!!item.glowDef} onReset={() => item.glowDef && edit({ emissionColor: item.glowDef.rgba }, (it) => ({ ...it, emissionColor: item.glowDef!.rgba }))}>
                  <ColorInput value={item.emissionColor} onChange={(c) => edit({ emissionColor: c }, (it) => ({ ...it, emissionColor: c }))} />
                </WithReset>
              </>
            )}
            {item.hasEmission && item.canGlowPower !== false && (
              <>
                <label>Glow</label>
                <Slider value={item.emissionPower} min={0} max={1} step={0.01} onChange={(v) => edit({ emissionPower: v }, (it) => ({ ...it, emissionPower: v }))} />
              </>
            )}
            {item.ignoreLights && (
              <>
                <label title="At 1 it shows its own colours, evenly lit">Ignore lights</label>
                <Slider value={item.ignoreLights.value} min={0} max={1} step={0.01} onChange={(v) => edit({ ignoreLights: v }, (it) => ({ ...it, ignoreLights: { ...it.ignoreLights!, value: v } }))} />
              </>
            )}
            {item.outline && (
              <>
                <label>Outline</label>
                <WithReset show onReset={() => edit({ lineColor: item.outline!.def, lineWidth: item.outline!.defWidth }, (it) => ({ ...it, outline: { ...it.outline!, rgba: it.outline!.def, width: it.outline!.defWidth } }))}>
                  <ColorInput value={item.outline.rgba} onChange={(c) => edit({ lineColor: c }, (it) => ({ ...it, outline: { ...it.outline!, rgba: c } }))} />
                </WithReset>
                <label>Outline width</label>
                <Slider value={item.outline.width} min={0} max={2} step={0.01} onChange={(v) => edit({ lineWidth: v }, (it) => ({ ...it, outline: { ...it.outline!, width: v } }))} />
              </>
            )}
          </div>
        </div>
      )}

      {item.panel && <PanelEditor panel={item.panel} edit={edit} />}

      {moves && (
        <div className="section">
          <h3>Movement</h3>
          <div className="kv">
            {item.hasAnime && (
              <>
                <label>Speed</label>
                <Slider value={item.animeSpeed} min={0} max={3} step={0.01} onChange={(v) => edit({ animeSpeed: v }, (it) => ({ ...it, animeSpeed: v }))} />
              </>
            )}
            {item.hasFk && (
              <>
                <label title="Pose the item's own bones">Item FK</label>
                <div>
                  <Switch on={item.fk} onChange={(fk) => edit({ fk }, (it) => ({ ...it, fk, jiggle: it.jiggle && { ...it.jiggle, active: !fk } }))} label="Item FK" />
                </div>
              </>
            )}
            {item.jiggle && (
              <>
                <label title="Parts that sway by themselves">Jiggle</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Switch on={item.jiggle.on} onChange={(on) => edit({ jiggle: on }, (it) => ({ ...it, jiggle: { ...it.jiggle!, on } }))} label="Jiggle" />
                  {item.hasFk && item.fk && <span className="hint" style={{ margin: 0 }}>Still while FK is on</span>}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {rows.length === 0 && !surface && !item.panel && !moves && (
        <div className="section">
          <div className="hint">Nothing to change</div>
        </div>
      )}
    </>
  );
}

function WithReset({ children, show, onReset }: { children: React.ReactNode; show: boolean; onReset: () => void }) {
  return (
    <div className="item-reset-row">
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
      {show && (
        <button className="btn icon small" title="Reset" aria-label="Reset" onClick={onReset}>
          <Icon name="undo" size={12} />
        </button>
      )}
    </div>
  );
}

/** One colour: its value and see-through, and the pattern on it (picture, colour, repeat, where it sits). */
function ColourEditor({ which, item, edit }: { which: string; item: ItemState; edit: ItemEdit }) {
  if (which === 'shadow' && item.shadow) {
    const s = item.shadow;
    return (
      <div className="kv item-editor">
        <label>Shadow tint</label>
        <WithReset show={!!s.def} onReset={() => s.def && setColor(edit, 6, s.def, (it) => ({ ...it, shadow: { ...it.shadow!, rgba: s.def! } }))}>
          <ColorInput value={s.rgba} onChange={(c) => setColor(edit, 6, c, (it) => ({ ...it, shadow: { ...it.shadow!, rgba: c } }))} />
        </WithReset>
      </div>
    );
  }
  const index = Number(which.slice(1));
  const c = item.colors.find((x) => x.index === index);
  if (!c) return null;
  const pat = item.patterns?.find((p) => p.index === index);
  const local = (rgba: RGBA) => (it: ItemState) => ({ ...it, colors: it.colors.map((x) => (x.index === index ? { ...x, rgba } : x)) });
  const patLocal = (f: (p: NonNullable<ItemState['patterns']>[number]) => NonNullable<ItemState['patterns']>[number]) => (it: ItemState) => ({
    ...it,
    patterns: it.patterns?.map((p) => (p.index === index ? f(p) : p)),
  });
  return (
    <div className="kv item-editor">
      <label>{COLOR_NAME(index)}</label>
      <WithReset show={!!c.def} onReset={() => c.def && setColor(edit, index, c.def, local(c.def))}>
        <ColorInput value={c.rgba} onChange={(v) => setColor(edit, index, v, local(v))} />
      </WithReset>
      {c.alpha && (
        <>
          <label>Opacity</label>
          <RangeNumber value={c.rgba[3]} min={0} max={1} step={0.01} label={`${COLOR_NAME(index)} opacity`} onChange={(a) => setColor(edit, index, [c.rgba[0], c.rgba[1], c.rgba[2], a], local([c.rgba[0], c.rgba[1], c.rgba[2], a]))} />
        </>
      )}
      {pat && (
        <>
          <label>Pattern</label>
          <PatternPicker name={pat.name} keyNow={pat.key} onPick={(key, name) => edit({ pattern: { index, pick: key } }, patLocal((p) => ({ ...p, key, name })))} />
          {pat.name && (
            <>
              <label>Pattern colour</label>
              <WithReset show={!!pat.def} onReset={() => pat.def && setColor(edit, index + 3, pat.def, patLocal((p) => ({ ...p, rgba: pat.def! })))}>
                <ColorInput value={pat.rgba} onChange={(v) => setColor(edit, index + 3, [v[0], v[1], v[2], pat.rgba[3]], patLocal((p) => ({ ...p, rgba: [v[0], v[1], v[2], p.rgba[3]] })))} />
              </WithReset>
              <label>Strength</label>
              <RangeNumber value={pat.rgba[3]} min={0} max={1} step={0.01} label="Pattern strength" onChange={(a) => setColor(edit, index + 3, [pat.rgba[0], pat.rgba[1], pat.rgba[2], a], patLocal((p) => ({ ...p, rgba: [p.rgba[0], p.rgba[1], p.rgba[2], a] })))} />
              <PlaceRows
                place={pat}
                def={pat.defPlace}
                onChange={(patch, next) => edit({ pattern: { index, ...patch } }, patLocal((p) => ({ ...p, ...next })))}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

function setColor(edit: ItemEdit, index: number, rgba: RGBA, local: (it: ItemState) => ItemState) {
  edit({ color: { index, rgba } }, local);
}

/** Repeat, offset, size and turn of a pattern or a panel's picture (as kv rows). */
function PlaceRows({ place, def, onChange }: { place: Place; def?: Place; onChange: (patch: Record<string, unknown>, next: Partial<Place>) => void }) {
  return (
    <>
      <label>Repeat</label>
      <div className="item-reset-row">
        <Switch on={place.repeat} onChange={(repeat) => onChange({ repeat }, { repeat })} label="Repeat" />
        <span style={{ flex: 1 }} />
        {def && (
          <button className="btn small solid" title="Reset placement" onClick={() => onChange({ repeat: def.repeat, offset: def.offset, size: def.size, rot: def.rot }, { ...def })}>
            <Icon name="undo" size={11} /> Placement
          </button>
        )}
      </div>
      <label>Offset</label>
      <div className="kv-axes">
        {[0, 1].map((k) => (
          <RangeNumber
            key={k}
            value={place.offset[k]}
            min={-1}
            max={1}
            step={0.01}
            label={k ? 'Up' : 'Across'}
            onChange={(v) => {
              const o: V2 = k ? [place.offset[0], v] : [v, place.offset[1]];
              onChange({ offset: k ? [null, v] : [v, null] }, { offset: o });
            }}
          />
        ))}
      </div>
      <label>Size</label>
      <div className="kv-axes">
        {[0, 1].map((k) => (
          <RangeNumber
            key={k}
            value={place.size[k]}
            min={0.01}
            max={20}
            step={0.01}
            label={k ? 'Tall' : 'Wide'}
            onChange={(v) => {
              const s: V2 = k ? [place.size[0], v] : [v, place.size[1]];
              onChange({ size: k ? [null, v] : [v, null] }, { size: s });
            }}
          />
        ))}
      </div>
      <label>Turn</label>
      <Slider value={place.rot} min={-1} max={1} step={0.01} onChange={(rot) => onChange({ rot }, { rot })} />
    </>
  );
}

// ------------------------------------------------------------------ pattern picker

interface PatternEntry {
  key: number;
  name: string;
  nameEn?: string;
  own: boolean;
  thumbFile?: string;
}
let patternList: PatternEntry[] | null = null; // the last one read, shown while it's read again
const patternThumbs = new Map<number, string>();
const thumbUrl = (file: string) => `sximg://thumb/?p=${encodeURIComponent(file)}`;

function PatternPicker({ name, keyNow, onPick }: { name: string; keyNow: number; onPick: (key: number, name: string) => void }) {
  return (
    <Popover
      width={340}
      placement="down"
      trigger={(open, toggle) => (
        <button className={`btn solid item-pick ${open ? 'on' : ''}`} onClick={toggle} title="Choose a pattern">
          <Icon name="grid" size={12} />
          <span>{name ? displayName({ name }) : 'None'}</span>
        </button>
      )}
    >
      {(close) => (
        <PatternGrid
          keyNow={name ? keyNow : 0}
          onPick={(k, n) => {
            onPick(k, n);
            close();
          }}
        />
      )}
    </Popover>
  );
}

function PatternGrid({ keyNow, onPick }: { keyNow: number; onPick: (key: number, name: string) => void }) {
  const [list, setList] = useState<PatternEntry[] | null>(patternList);
  const [q, setQ] = useState('');
  const [, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    void call<{ patterns: PatternEntry[] }>('item.patterns').then((r) => {
      if (!r) return;
      patternList = r.patterns.filter((p) => p.key > 0);
      if (alive) setList(patternList);
    });
    return () => {
      alive = false;
    };
  }, []);
  // Studio's own patterns' pictures, a batch at a time (kept for the session)
  useEffect(() => {
    if (!list) return;
    let alive = true;
    const want = list.filter((p) => !p.own && !patternThumbs.has(p.key)).map((p) => p.key);
    void (async () => {
      for (let i = 0; i < want.length && alive; i += 40) {
        const r = await call<{ thumbs: Record<string, string> }>('item.patternThumbs', { keys: want.slice(i, i + 40) });
        if (!r) return; // tried again the next time it's opened
        for (const k of want.slice(i, i + 40)) patternThumbs.set(k, r.thumbs[String(k)] ?? '');
        if (alive) bump((n) => n + 1);
      }
    })();
    return () => {
      alive = false;
    };
  }, [list]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((p) => words.every((w) => (p.nameEn ?? p.name).toLowerCase().includes(w) || p.name.toLowerCase().includes(w)));
  return (
    <div className="item-grid-pop">
      <input className="input" placeholder={list ? `Search ${list.length} patterns…` : 'Reading the patterns…'} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="item-grid">
        <div {...pressable} className={`item-tile ${keyNow <= 0 ? 'on' : ''}`} onClick={() => onPick(0, '')} title="No pattern">
          <span className="item-tile-none">None</span>
        </div>
        {shown.map((p) => {
          const src = p.own ? (p.thumbFile ? thumbUrl(p.thumbFile) : '') : patternThumbs.get(p.key);
          const label = p.nameEn ?? p.name;
          return (
            <div key={p.key} {...pressable} className={`item-tile ${p.key === keyNow ? 'on' : ''}`} onClick={() => onPick(p.key, p.name)} title={label}>
              {src ? <img src={src} alt="" draggable={false} loading="lazy" /> : <span className="item-tile-none">{label}</span>}
            </div>
          );
        })}
      </div>
      <div className="hint" style={{ margin: 0 }}>Your patterns go in UserData/pattern</div>
    </div>
  );
}

// ------------------------------------------------------------------ picture panels

function PanelEditor({ panel, edit }: { panel: NonNullable<ItemState['panel']>; edit: ItemEdit }) {
  const name = panel.file ? panel.file.replace(/\.png$/i, '') : '';
  const local = (next: Partial<NonNullable<ItemState['panel']>>) => (it: ItemState) => ({ ...it, panel: { ...it.panel!, ...next } });
  return (
    <div className="section">
      <h3>
        Picture
        <Help text="A PNG from UserData/bg." />
      </h3>
      <div className="kv">
        <label>Picture</label>
        <Popover
          width={360}
          placement="down"
          trigger={(open, toggle) => (
            <button className={`btn solid item-pick ${open ? 'on' : ''}`} onClick={toggle} title="Choose the picture">
              <Icon name="image" size={12} />
              <span>{name || 'None'}</span>
            </button>
          )}
        >
          {(close) => (
            <PictureGrid
              file={panel.file}
              onPick={(file) => {
                edit({ panel: { file } }, local({ file }));
                close();
              }}
            />
          )}
        </Popover>
        <label>Tint</label>
        <ColorInput value={panel.rgba} onChange={(c) => edit({ color: { index: 0, rgba: c } }, local({ rgba: c }))} />
        <PlaceRows place={panel} onChange={(patch, next) => edit({ panel: patch }, local(next))} />
      </div>
    </div>
  );
}

function PictureGrid({ file, onPick }: { file: string; onPick: (file: string) => void }) {
  const [got, setGot] = useState<{ folder: string; files: string[] } | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    let alive = true;
    void call<{ folder: string; files: string[] }>('item.pictures').then((r) => alive && r && setGot(r));
    return () => {
      alive = false;
    };
  }, []);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const files = (got?.files ?? []).filter((f) => words.every((w) => f.toLowerCase().includes(w)));
  return (
    <div className="item-grid-pop">
      <input className="input" placeholder={got ? `Search ${got.files.length} pictures…` : 'Reading the folder…'} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="item-grid wide">
        <div {...pressable} className={`item-tile ${!file ? 'on' : ''}`} onClick={() => onPick('')} title="No picture">
          <span className="item-tile-none">None</span>
        </div>
        {got &&
          files.map((f) => (
            <div key={f} {...pressable} className={`item-tile ${f.toLowerCase() === file.toLowerCase() ? 'on' : ''}`} onClick={() => onPick(f)} title={f}>
              <img src={thumbUrl(`${got.folder}\\${f}`)} alt="" draggable={false} loading="lazy" />
            </div>
          ))}
      </div>
      {got && !got.files.length && <div className="hint" style={{ margin: 0 }}>No pictures in UserData/bg</div>}
      {got && window.studioEx?.openFolder && (
        <button className="btn small solid" onClick={() => window.studioEx?.openFolder?.(got.folder)}>
          Open the folder
        </button>
      )}
    </div>
  );
}
