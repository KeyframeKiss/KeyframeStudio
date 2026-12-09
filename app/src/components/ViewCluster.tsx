import { SplitMenu } from './MenuBits';
import { GhostsOptions, GhostsToggle, PathsOptions, PathsToggle } from './ViewportControls';
import { HandleModes, HandlesOptions, HandlesToggle, OverlaysOptions, OverlaysToggle, OverlaySync } from './ViewportOverlays';

/** Character › Posing and Body: the skeleton and the handles (paths and ghosts are for animating). */
export function PoseViewCluster() {
  return (
    <div className="view-cluster in-tabs" role="group" aria-label="Shown in Studio's view">
      <OverlaySync />
      <SplitMenu toggle={<OverlaysToggle />} title="Overlay options" width={320}>
        <OverlaysOptions />
      </SplitMenu>
      <SplitMenu toggle={<HandlesToggle />} title="Handle options" width={300}>
        <HandlesOptions />
      </SplitMenu>
    </div>
  );
}

/**
 * What's drawn in Studio's view, in one compact group: motion paths, ghosts, overlays and handles, each an icon
 * toggle with its own options (▾), and the handles' Move / Rotate / Scale (also in the handles' menu, so a narrow bar
 * can leave them out).
 */
export function ViewCluster({ label = true, modes = true }: { label?: boolean; modes?: boolean }) {
  return (
    <div className="view-cluster" role="group" aria-label="Shown in Studio's view">
      {label && <span className="vc-label">View</span>}
      <SplitMenu toggle={<PathsToggle />} title="Motion path options" width={260}>
        <PathsOptions />
      </SplitMenu>
      <SplitMenu toggle={<GhostsToggle />} title="Ghost options" width={260}>
        <GhostsOptions />
      </SplitMenu>
      <span className="vc-sep" />
      <SplitMenu toggle={<OverlaysToggle />} title="Overlay options" width={320}>
        <OverlaysOptions />
      </SplitMenu>
      <SplitMenu toggle={<HandlesToggle />} title="Handle options" width={300}>
        <HandlesOptions />
      </SplitMenu>
      {modes && <HandleModes />}
    </div>
  );
}
