import { useEffect, useRef, useState } from 'react';
import { bridge } from '../bridge/client';
import { setStudioUi, useStudioUi } from '../state/studioUi';
import { toast, useStore } from '../state/store';
import { RangeNumber } from './DragNumber';
import { Help } from './Help';
import { Switch } from './LookPanel';
import { Page, Section } from './Page';

interface StudioOptions {
  cameraSpeed: number;
  mouseX: number;
  mouseY: number;
  routeWidth: number;
}

/** Settings › Studio window: how CharaStudio's own window looks while Keyframe Studio drives it. */
export function StudioWindowPage() {
  const ui = useStudioUi((s) => s.ui);
  const status = useStore((s) => s.status);
  return (
    <Page
      max={900}
      title={
        <>
          Studio window
          <Help text="Hide CharaStudio's menus while you edit here." />
        </>
      }
    >
      {!ui ? (
        <div className="hint">{status === 'open' ? 'Needs the latest plugin' : 'Not connected'}</div>
      ) : (
        <div className="look-card">
          <div className="look-card-body sw-rows">
            <Row title="Clean Studio window" help="Hides Studio's menus and plugin panels.">
              <Switch on={ui.clean} onChange={(v) => setStudioUi({ clean: v })} />
            </Row>
            <Row title="Keep Timeline's window" help="Off hides it too.">
              <Switch on={ui.timeline} onChange={(v) => setStudioUi({ timeline: v })} />
            </Row>
            <Row title="Keep move / rotate handles" help="Gizmos in Studio's viewport.">
              <Switch on={ui.handles} onChange={(v) => setStudioUi({ handles: v })} />
            </Row>
            {ui.hideAllUi && (
              <Row title="Use HideAllUI" help="Let HideAllUI do the hiding.">
                <Switch on={ui.useHideAllUi} onChange={(v) => setStudioUi({ useHideAllUi: v })} />
              </Row>
            )}
            <div className="sw-foot">
              Done by <b>{ui.provider}</b>
              {ui.clean && ui.hidden > 0 && <span> · {ui.hidden} hidden</span>}
            </div>
          </div>
        </div>
      )}
      {status === 'open' && <StudioCameraOptions />}
    </Page>
  );
}

/** Studio's own camera settings: how fast it moves with the keys and turns with the mouse (saved in Studio's options). */
function StudioCameraOptions() {
  const [o, setO] = useState<StudioOptions | null>(null);
  const timer = useRef(0);
  useEffect(() => {
    bridge
      .request<StudioOptions>('studio.options', {})
      .then(setO)
      .catch(() => setO(null));
  }, []);
  if (!o) return null;
  const change = (patch: Partial<StudioOptions>) => {
    setO({ ...o, ...patch });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () =>
        bridge
          .request<StudioOptions>('studio.options', patch)
          .catch((e) => toast((e as Error).message, 'error')),
      250,
    );
  };
  const row = (title: string, help: string, key: keyof StudioOptions, min: number, max: number, step: number) => (
    <Row title={title} help={help}>
      <span className="sw-num">
        <RangeNumber value={o[key]} min={min} max={max} step={step} digits={step < 1 ? 2 : 0} label={title} onChange={(v) => change({ [key]: v })} />
      </span>
    </Row>
  );
  return (
    <Section title="Studio's camera" help="Same as Studio's Options panel.">
      <div className="look-card">
        <div className="look-card-body sw-rows">
          {row('Move speed', 'Keyboard and right mouse button.', 'cameraSpeed', 0.1, 5, 0.05)}
          {row('Turn speed, across', 'Mouse, left and right.', 'mouseX', 0.1, 5, 0.05)}
          {row('Turn speed, up and down', 'Mouse, up and down.', 'mouseY', 0.1, 5, 0.05)}
          {row('Route line width', 'Routes in Studio’s view.', 'routeWidth', 1, 50, 1)}
        </div>
      </div>
    </Section>
  );
}

function Row({ title, help, children }: { title: string; help: string; children: React.ReactNode }) {
  return (
    <div className="sw-row">
      <span>
        {title}
        <Help text={help} />
      </span>
      {children}
    </div>
  );
}
