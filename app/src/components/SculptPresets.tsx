import { useCallback, useEffect, useState } from 'react';
import { bridge } from '../bridge/client';
import { toast } from '../state/store';
import { ask } from './Dialogs';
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
 * Character › Sculpt › Presets: everything sculpted on this character or item, saved as a file to put on others (the
 * same body: as is; another mesh: that part is left out). Their layers are replaced, or kept with the preset's beside.
 */
export function SculptPresets({ id, ids }: { id: number; ids: number[] }) {
  const [list, setList] = useState<Preset[]>([]);
  const [keep, setKeep] = useState(false);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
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
    <div className="pe-card">
      <div className="pe-card-head">
        <b>Presets</b>
        <Help text="Save everything sculpted here (every layer and part, with subdivision and hidden faces) as a preset file, then put it on other characters or items. Parts whose mesh differs (another body type, other clothes) are left out. Keep my layers: the preset's layers go beside this one's instead of replacing them." />
        <span className="spacer" />
        <button className="btn small solid" onClick={() => setPrompt({ title: 'Save a sculpt preset', value: '', placeholder: 'Athletic shoulders', ok: (v) => v.trim() && void save(v.trim()) })}>
          <Icon name="plus" size={11} /> Save as preset
        </button>
      </div>
      {list.length === 0 ? (
        <p className="sculpt-how">No presets yet.</p>
      ) : (
        <>
          <div className="sculpt-presets">
            {list.map((p) => (
              <div key={p.path} className="sculpt-preset">
                <span className="sculpt-layer-name" title={p.layers.join(', ')}>
                  {p.name}
                  <small> · {p.layers.length} layer{p.layers.length === 1 ? '' : 's'}</small>
                </span>
                <button className="btn small solid" onClick={() => void put(p)} title={ids.length > 1 ? `Put it on the ${ids.length} selected` : 'Put it on this one'}>
                  Put on
                </button>
                <button
                  className="btn icon solid"
                  aria-label="Delete the preset"
                  title="Delete the preset file"
                  onClick={async () => {
                    if (await ask(`Delete the preset “${p.name}”?\n\nThe file is removed; what it was put on stays as it is.`))
                      bridge.request('shape.presetDelete', { path: p.path }).then(load, fail);
                  }}
                >
                  <Icon name="trash" size={11} />
                </button>
              </div>
            ))}
          </div>
          <div className="sculpt-switches">
            <button className={`btn small solid ${keep ? 'on' : ''}`} aria-pressed={keep} onClick={() => setKeep(!keep)} title="The preset's layers go beside the ones already here (matched by name) instead of replacing them">
              Keep my layers
            </button>
          </div>
        </>
      )}
      {prompt && <PromptDialog p={prompt} onClose={() => setPrompt(null)} />}
    </div>
  );
}
