import { useCallback, useEffect, useState } from 'react';
import { bridge } from '../bridge/client';
import { displayName, toast, useStore } from '../state/store';
import { ask } from './Dialogs';
import { SwitchCard } from './EditorBits';
import { Help } from './Help';
import { Icon } from './Icon';
import { PromptDialog, type PromptState } from './PromptDialog';

interface Preset {
  path: string;
  name: string;
  time: number;
  layers: string[];
}

/**
 * Sculpt › Share: everything sculpted here as a preset file to put on others, copied straight to another character, or
 * kept when this character is replaced. Matching meshes take it as it is; a part whose mesh differs is left out.
 */
export function SculptPresets({
  id,
  ids,
  isChara,
  keepOnReplace,
  onKeepOnReplace,
  hasLayers,
}: {
  id: number;
  ids: number[];
  isChara: boolean;
  keepOnReplace: boolean;
  onKeepOnReplace: (v: boolean) => void;
  hasLayers: boolean;
}) {
  const [list, setList] = useState<Preset[]>([]);
  const [keep, setKeep] = useState(false);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const nodes = useStore((s) => s.nodes);
  const others = Object.values(nodes).filter((n) => n.type === 'Char' && n.id !== id);
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e), 'error');
  const load = useCallback(() => {
    bridge.request<Preset[]>('shape.presets').then(setList, () => {});
  }, []);
  useEffect(load, [load]);

  const save = (name: string) =>
    bridge.request('shape.presetSave', { id, name }).then(() => {
      toast(`Saved the preset “${name}”`, 'done');
      load();
    }, fail);
  const put = (p: Preset) =>
    bridge.request<{ applied: number; parts: number }>('shape.presetLoad', { ids, path: p.path, keep }).then((r) => {
      toast(r.parts ? `“${p.name}” put on (${r.parts} part${r.parts === 1 ? '' : 's'})` : `Nothing of “${p.name}” fits here (another body or other clothes)`, r.parts ? 'done' : 'info');
    }, fail);

  return (
    <section className="pe-card sculpt-panel" aria-label="Share">
      <div className="sculpt-panel-head">
        <b>Share</b>
        <Help text="Presets: everything sculpted here (every layer and part, with finer points, hidden faces and masks) as a file to put on other characters or items. Parts that are built differently (another body type, other clothes) are left out. Keep my layers: the preset's go beside the ones already there instead of replacing them." />
        <span className="spacer" />
        <button className="btn small solid" disabled={!hasLayers} onClick={() => setPrompt({ title: 'Save a sculpt preset', value: '', placeholder: 'Athletic shoulders', ok: (v) => v.trim() && void save(v.trim()) })}>
          <Icon name="plus" size={11} /> Save as preset
        </button>
      </div>

      {list.length > 0 ? (
        <div className="sculpt-group">
          <h4>Presets</h4>
          <div className="ed-list">
            {list.map((p) => (
              <div key={p.path} className="ed-item">
                <span className="sculpt-preset-name" title={p.layers.join(', ')}>
                  <b>{p.name}</b>
                  <span className="sub">
                    {p.layers.length} layer{p.layers.length === 1 ? '' : 's'}
                  </span>
                </span>
                <button className="btn small solid" onClick={() => void put(p)} title={ids.length > 1 ? `Put it on the ${ids.length} selected` : 'Put it on this one'}>
                  Put on
                </button>
                <button
                  className="btn icon solid"
                  aria-label="Delete the preset"
                  title="Delete the preset file"
                  onClick={async () => {
                    if (await ask(`Delete the preset “${p.name}”?\n\nThe file is removed; what it was put on stays as it is.`)) bridge.request('shape.presetDelete', { path: p.path }).then(load, fail);
                  }}
                >
                  <Icon name="trash" size={11} />
                </button>
              </div>
            ))}
          </div>
          <div className="ed-options">
            <SwitchCard on={keep} label="Keep my layers" help="The preset's layers go beside the ones already here (matched by name) instead of replacing them." onChange={setKeep} />
          </div>
        </div>
      ) : (
        <p className="sculpt-empty">No presets yet.</p>
      )}

      {isChara && (
        <div className="sculpt-group">
          <h4>
            Characters
            <Help text="Copy to: give another character these layers straight away (body and hair; each outfit's clothes stay its own). Keep when replaced: when this character is swapped for another with Studio's Change character, the new one keeps the body and hair sculpting, where the body type matches." />
          </h4>
          <div className="sculpt-switches">
            <select
              className="input sculpt-copy-to"
              value=""
              disabled={!hasLayers || !others.length}
              aria-label="Copy the sculpting to another character"
              onChange={async (e) => {
                if (!e.target.value) return;
                try {
                  await bridge.request('shape.copy', { id, to: [Number(e.target.value)] });
                  toast('Sculpting copied', 'done');
                } catch (err) {
                  fail(err);
                }
              }}
            >
              <option value="">{others.length ? 'Copy to another character…' : 'No other character to copy to'}</option>
              {others.map((n) => (
                <option key={n.id} value={n.id}>
                  {displayName(n)}
                </option>
              ))}
            </select>
            <SwitchCard on={keepOnReplace} label="Keep when replaced" onChange={onKeepOnReplace} />
          </div>
        </div>
      )}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </section>
  );
}
