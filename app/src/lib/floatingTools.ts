import { create } from 'zustand';
import { bridge } from '../bridge/client';
import { syncStudioUi } from '../state/studioUi';

/** Which of the floating tools show: the brushes (Sculpt and Wet) or the camera. Both windows read it here. */
export type ToolsTab = 'brush' | 'camera';
export const TAB_KEY = 'kf.tools.tab';
export function toolsTab(): ToolsTab {
  try {
    return localStorage.getItem(TAB_KEY) === 'camera' ? 'camera' : 'brush';
  } catch {
    return 'brush';
  }
}
export function saveToolsTab(tab: ToolsTab) {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    /* storage unavailable: this window only */
  }
}

/** Are the floating tools open over CharaStudio? (their window: electron/tools.cjs, components/FloatingTools) */
export const useToolsOpen = create<{ open: boolean; tab: ToolsTab }>(() => ({ open: false, tab: toolsTab() }));

/** A page with the brush is left, or the floating tools closed: the brush goes off, unless the tools are still using it. */
export function putBrushAway() {
  const t = useToolsOpen.getState();
  if (!t.open || t.tab !== 'brush') bridge.request('shape.brush', { on: false, tool: 'sculpt' }).catch(() => {});
}

export async function openTools(on: boolean, tab?: ToolsTab) {
  if (on && tab) {
    saveToolsTab(tab);
    useToolsOpen.setState({ tab });
  }
  await window.studioEx?.tools?.open(on).catch(() => false); // the state follows through onChange
}

/** These tools over Studio, or away again when they're the ones showing. */
export function toggleTools(tab: ToolsTab) {
  const t = useToolsOpen.getState();
  void openTools(!(t.open && t.tab === tab), tab);
}

/** The app's window follows the tools' (opened, or closed from their own ✕). */
export function watchTools() {
  const t = window.studioEx?.tools;
  if (!t) return;
  // Studio's menus hidden or shown from the tools
  window.addEventListener('storage', (e) => {
    if (e.key === TAB_KEY) useToolsOpen.setState({ tab: toolsTab() });
    if (e.key === 'kf.studioUi' && bridge.status === 'open') void syncStudioUi();
  });
  t.isOpen().then((open) => useToolsOpen.setState({ open }), () => {});
  t.onChange((open) => {
    const was = useToolsOpen.getState().open;
    useToolsOpen.setState({ open });
    if (was && !open) putBrushAway();
  });
}
