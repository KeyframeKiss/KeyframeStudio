import { useCallback, useEffect, useState } from 'react';
import { Page } from './Page';
import { EditorHead, EditorTitle } from './EditorBits';
import { LookPanel, Switch } from './LookPanel';
import { EffectsPage } from './EffectsPage';
import { ScopesPanel } from './ScopesPanel';
import { GradingCard, gradingSummary } from './GradingCard';
import { bridge } from '../bridge/client';
import { call, displayName, showTab, toast, useStore } from '../state/store';

/**
 * Look › Picture: everything that shapes the final picture, as a short list (one line per effect: on or off and a
 * few words of what it's set to) and the picked effect's settings beside it. Where Studio and Keyframe Studio both
 * have an effect (depth of field, vignette, fog) it's one entry with both inside. Lights live under Lighting;
 * materials under Materials.
 */

type Named = { id: number; name: string; nameEn?: string | null };
interface LookState {
  effects: Record<string, unknown> & { lut: number; lut2: number; lutBlend: number };
  toon: { ramp: number };
  luts: Named[];
  ramps: Named[];
}
type FxVals = Record<string, number | boolean | number[]>;
interface FxState {
  effects: Record<string, FxVals>;
}

interface Item {
  id: string;
  title: string;
  group: 'Colour' | 'Lens' | 'Atmosphere' | 'Characters' | 'Mods';
  help: string;
  /** Studio's cards (LookPanel ids) and Keyframe Studio's (EffectsPage ids) shown in the editor */
  studio?: string[];
  ours?: string[];
  /** the one switch the list row can flip */
  toggle?: { studio: string } | { fx: string };
}

const ITEMS: Item[] = [
  { id: 'lut', title: 'Colour grade', group: 'Colour', help: 'LUTs that tint the whole picture.', studio: ['lut'], ours: ['lut'] },
  { id: 'grade', title: 'Colour correction', group: 'Colour', help: 'Exposure, white balance, contrast and saturation.', ours: ['grade'], toggle: { fx: 'grade' } },
  { id: 'grading', title: 'Grading', group: 'Colour', help: 'Tone curves, split toning and film looks.', toggle: { fx: 'grading' } },
  { id: 'bloom', title: 'Bloom', group: 'Colour', help: 'Bright areas glow.', ours: ['bloom'], studio: ['bloom'] },
  { id: 'dof', title: 'Depth of field', group: 'Lens', help: 'Blur away from the focus.', ours: ['dof'], studio: ['dof'] },
  { id: 'vignette', title: 'Vignette', group: 'Lens', help: 'Darkened corners.', ours: ['vignette'], studio: ['vignette'] },
  { id: 'aberration', title: 'Chromatic aberration', group: 'Lens', help: 'Coloured fringes towards the edges.', ours: ['aberration'], toggle: { fx: 'aberration' } },
  { id: 'distortion', title: 'Lens distortion', group: 'Lens', help: 'Barrel or pincushion.', ours: ['distortion'], toggle: { fx: 'distortion' } },
  { id: 'sharpen', title: 'Sharpen', group: 'Lens', help: 'Crisper detail without halos.', ours: ['sharpen'], toggle: { fx: 'sharpen' } },
  { id: 'grain', title: 'Film grain', group: 'Lens', help: 'Fine moving noise, like film.', ours: ['grain'], toggle: { fx: 'grain' } },
  { id: 'flare', title: 'Lens flare', group: 'Lens', help: 'Ghosts and a halo from bright spots.', ours: ['flare'], toggle: { fx: 'flare' } },
  { id: 'lightFlare', title: 'Flares on lights', group: 'Lens', help: 'A flare at each light.', ours: ['lightFlare'], toggle: { fx: 'lightFlare' } },
  { id: 'dirt', title: 'Lens dirt', group: 'Lens', help: 'Smudges and dust on the lens.', ours: ['dirt'], toggle: { fx: 'dirt' } },
  { id: 'motionBlur', title: 'Motion blur', group: 'Lens', help: 'Moving things smear.', ours: ['motionBlur'], toggle: { fx: 'motionBlur' } },
  { id: 'fog', title: 'Distance fog', group: 'Atmosphere', help: 'Haze with distance.', ours: ['fog'], studio: ['fog'] },
  { id: 'sun', title: 'Sun shafts', group: 'Atmosphere', help: 'Light rays from a sun caster set in Studio.', studio: ['sun'], toggle: { studio: 'sunShafts' } },
  { id: 'mist', title: 'Ground fog', group: 'Atmosphere', help: 'Fog from the floor up.', ours: ['mist'], toggle: { fx: 'mist' } },
  { id: 'beams', title: 'Light beams', group: 'Atmosphere', help: 'Visible beams in spotlight cones.', ours: ['beams'], toggle: { fx: 'beams' } },
  { id: 'weather', title: 'Weather', group: 'Atmosphere', help: 'Rain, snow, dust or petals.', ours: ['weather'], toggle: { fx: 'weather' } },
  { id: 'clouds', title: 'Sky clouds', group: 'Atmosphere', help: 'Clouds over the map.', ours: ['clouds'], toggle: { fx: 'clouds' } },
  { id: 'underwater', title: 'Underwater', group: 'Atmosphere', help: 'Seen through water.', ours: ['underwater'], toggle: { fx: 'underwater' } },
  { id: 'ssao', title: 'Ambient occlusion', group: 'Atmosphere', help: 'Soft shade where things meet.', ours: ['ao'], studio: ['ssao'] },
  { id: 'toon', title: 'Toon shading', group: 'Characters', help: 'Shadow ramp, colour and outlines.', studio: ['toon'] },
  { id: 'xukmi', title: 'xukmi FX', group: 'Mods', help: 'Effects placed as items by the xukmi FX mod.', ours: ['xukmi'] },
];

const n2 = (v: unknown) => (typeof v === 'number' ? v.toFixed(2) : '');

export function PicturePage() {
  const status = useStore((s) => s.status);
  const revision = useStore((s) => s.revision);
  const [look, setLook] = useState<LookState | null>(null);
  const [fx, setFx] = useState<FxState | null>(null);
  const [xukmi, setXukmi] = useState<{ installed: boolean; items: { visible: boolean }[] } | null>(null);
  const [pick, setPickState] = useState(() => {
    try {
      return localStorage.getItem('kf.picture.pick') || 'lut';
    } catch {
      return 'lut';
    }
  });
  const [scopes, setScopesState] = useState(() => {
    try {
      return localStorage.getItem('kf.scopes.open') === '1';
    } catch {
      return false;
    }
  });
  const setScopes = (v: boolean) => {
    setScopesState(v);
    try {
      localStorage.setItem('kf.scopes.open', v ? '1' : '0');
    } catch {
      /* not remembered; fine */
    }
  };
  const setPick = (id: string) => {
    setPickState(id);
    try {
      localStorage.setItem('kf.picture.pick', id);
    } catch {
      /* not remembered; fine */
    }
  };

  const load = useCallback(() => {
    call<LookState>('look.get').then((l) => l && setLook(l));
    bridge
      .request<FxState>('fx.get')
      .then(setFx)
      .catch(() => setFx(null));
    call<{ installed: boolean; items: { visible: boolean }[] }>('fx.xukmi').then((x) => x && setXukmi(x));
  }, []);
  useEffect(() => {
    if (status === 'open') load();
  }, [status, revision, load]);
  // edits in the cards: the list's summaries catch up a moment later (not on every frame of a drag)
  useEffect(() => {
    let t = 0;
    const h = () => {
      window.clearTimeout(t);
      t = window.setTimeout(load, 350);
    };
    window.addEventListener('kf:picture-edited', h);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('kf:picture-edited', h);
    };
  }, [load]);
  useEffect(() => {
    const h = () => load();
    for (const ev of ['studioex:look-changed', 'kf:history', 'kf:picture-changed', 'focus']) window.addEventListener(ev, h);
    const off = bridge.on('fx.changed', (d) => setFx(d as FxState));
    return () => {
      for (const ev of ['studioex:look-changed', 'kf:history', 'kf:picture-changed', 'focus']) window.removeEventListener(ev, h);
      off?.();
    };
  }, [load]);

  const e = look?.effects;
  const ours = (id: string) => fx?.effects[id];
  const name = (list: Named[] | undefined, id: number) => {
    const x = list?.find((n) => n.id === id);
    return x ? displayName({ name: x.name, nameEn: x.nameEn ?? undefined }) : '';
  };

  /** Is it doing anything, and what, in a few words. */
  const state = (it: Item): { on: boolean; text: string } => {
    const s = (k: string) => e?.[k] === true;
    const o = (k: string) => ours(k)?.on === true;
    switch (it.id) {
      case 'lut': {
        const files = o('lut') ? [ours('lut')?.a, ours('lut')?.b].filter((x) => typeof x === 'string' && x).map((x) => String(x).replace(/^.*\//, '').replace(/\.(cube|png)$/i, '')) : [];
        return { on: true, text: [name(look?.luts, e?.lut ?? -1), (e?.lutBlend ?? 0) > 0 ? `→ ${name(look?.luts, e?.lut2 ?? -1)} ${n2(e?.lutBlend)}` : '', files.length ? `+ ${files.join(', ')}` : ''].filter(Boolean).join(' ') };
      }
      case 'grading':
        return { on: o('grading'), text: gradingSummary(ours('grading') as Parameters<typeof gradingSummary>[0]) };
      case 'bloom':
      case 'ssao': {
        const mine = it.id === 'bloom' ? 'bloom' : 'ao';
        const a = o(mine);
        const b = s(it.id);
        const what = it.id === 'bloom' ? `intensity ${n2(ours('bloom')?.intensity)}` : `radius ${n2(ours('ao')?.radius)} m`;
        return { on: a || b, text: a && b ? 'Both on: they stack' : a ? `Keyframe Studio, ${what}` : b ? (it.id === 'bloom' ? `Studio’s, intensity ${n2(e?.bloomIntensity)}` : `Studio’s, radius ${n2(e?.ssaoRadius)}`) : 'Off' };
      }
      case 'sun':
        return { on: s('sunShafts'), text: s('sunShafts') ? 'On' : 'Off' };
      case 'toon':
        return { on: true, text: name(look?.ramps, look?.toon.ramp ?? -1) || 'Ramp' };
      case 'xukmi': {
        const n = xukmi?.items.filter((i) => i.visible).length ?? 0;
        return { on: n > 0, text: n ? `${n} showing` : 'None showing' };
      }
      case 'dof':
      case 'vignette':
      case 'fog': {
        const studioKey = it.id;
        const a = o(it.id);
        const b = s(studioKey);
        const what = it.id === 'dof' ? ['Fixed', 'view centre', 'eyes'][Math.round(Number(ours('dof')?.autoFocus ?? 0))] : it.id === 'vignette' ? `${n2(ours('vignette')?.intensity)}` : 'two-tone';
        return { on: a || b, text: a && b ? 'Both on: they stack' : a ? `Keyframe Studio, ${what}` : b ? 'Studio’s own' : 'Off' };
      }
      default: {
        const v = ours(it.id);
        if (!v?.on) return { on: false, text: 'Off' };
        const first = Object.entries(v).find(([k, x]) => k !== 'on' && typeof x === 'number');
        return { on: true, text: first ? `${first[0].charAt(0).toUpperCase()}${first[0].slice(1)} ${n2(first[1])}` : 'On' };
      }
    }
  };

  const flip = async (it: Item, v: boolean) => {
    if (!it.toggle) return;
    try {
      if ('studio' in it.toggle) {
        await bridge.request('look.set', { effects: { [it.toggle.studio]: v } });
        window.dispatchEvent(new Event('studioex:look-changed'));
      } else {
        await bridge.request('fx.set', { effect: it.toggle.fx, values: { on: v } });
        window.dispatchEvent(new Event('kf:picture-changed'));
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const items = ITEMS.filter((it) => it.id !== 'xukmi' || xukmi?.installed);
  const cur = items.find((it) => it.id === pick) ?? items[0];
  const groups = [...new Set(items.map((it) => it.group))];

  return (
    <Page max={1400}>
      <div className="look-page-bar">
        <span style={{ flex: 1 }} />
        <button className={`btn solid ${scopes ? 'on' : ''}`} aria-pressed={scopes} title="Histogram, waveform and vectorscope" onClick={() => setScopes(!scopes)}>
          Scopes
        </button>
        <button
          className="btn solid"
          title="Back to Studio's default look"
          onClick={() => call('look.resetDefault').then((r) => r !== undefined && window.dispatchEvent(new Event('studioex:look-changed')))}
        >
          Reset Studio settings
        </button>
        <button
          className="btn solid"
          title="Turn off Studio's own effects"
          onClick={() =>
            bridge
              .request('look.set', { effects: { bloom: false, ssao: false, dof: false, vignette: false, fog: false, sunShafts: false } })
              .then(() => window.dispatchEvent(new Event('studioex:look-changed')))
              .catch((err) => toast((err as Error).message, 'error'))
          }
        >
          Studio effects off
        </button>
        <button className="btn solid" title="Turn off and reset every effect" onClick={() => call('fx.reset').then(() => window.dispatchEvent(new Event('kf:history')))}>
          Reset effects
        </button>
        <button className="btn solid" onClick={() => showTab('look', 'presets')}>
          Save as a look…
        </button>
      </div>

      <div className="pic2">
        <nav className="pic-list" aria-label="Effects">
          {groups.map((g) => (
            <section key={g}>
              <h3 className="pic-list-group">{g}</h3>
              {items
                .filter((it) => it.group === g)
                .map((it) => {
                  const st = state(it);
                  return (
                    <div key={it.id} className={`pic-item ${cur?.id === it.id ? 'on' : ''} ${st.on ? 'active' : ''}`}>
                      <button className="pic-item-btn" aria-pressed={cur?.id === it.id} onClick={() => setPick(it.id)}>
                        <span className={`pic-dot ${st.on ? 'on' : ''}`} />
                        <span className="pic-item-name">{it.title}</span>
                        <small className="pic-item-sum">{st.text}</small>
                      </button>
                      {it.toggle && <Switch on={st.on} onChange={(v) => flip(it, v)} label={it.title} />}
                    </div>
                  );
                })}
            </section>
          ))}
        </nav>

        {cur && (
          <section className="pic-editor" aria-label={cur.title}>
            {scopes && <ScopesPanel />}
            <EditorHead title={cur.title} help={cur.help} />
            {/* a lone card doesn't repeat the head's title */}
            <EditorTitle.Provider value={(cur.id === 'grading' ? 1 : 0) + (cur.ours?.length ?? 0) + (cur.studio?.length ?? 0) === 1 ? cur.title : null}>
              <div className="pic-editor-cards">
                {cur.id === 'grading' && <GradingCard />}
                {cur.ours && <EffectsPage key={`o${cur.id}`} only={cur.ours} />}
                {cur.studio && <LookPanel key={`s${cur.id}`} cards={cur.studio} />}
              </div>
            </EditorTitle.Provider>
          </section>
        )}
      </div>
    </Page>
  );
}
