import { toggleTools, useToolsOpen, type ToolsTab } from '../lib/floatingTools';
import { Icon } from './Icon';

/** On the Sculpt and Wet pages and Shoot's Camera: their tools in a small window that stays on top of CharaStudio. */
export function FloatButton({ tab = 'brush', small }: { tab?: ToolsTab; small?: boolean }) {
  const on = useToolsOpen((s) => s.open && s.tab === tab);
  if (!window.studioEx?.tools) return null;
  return (
    <button className={`btn solid ${small ? 'small' : ''} ${on ? 'on' : ''}`} aria-pressed={on} title="Keep the tools on top of CharaStudio" onClick={() => toggleTools(tab)}>
      <Icon name="pin" size={12} /> Over Studio
    </button>
  );
}
