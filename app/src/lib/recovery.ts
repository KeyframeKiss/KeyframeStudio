import { bridge } from '../bridge/client';
import { ask } from '../components/Dialogs';
import { toast } from '../state/store';

interface Offer {
  path: string;
  time: number;
  scene?: string | null;
}

let asked = false;
/** a check under way (two quick reconnects must not ask twice) */
let checking = false;

/**
 * After Studio closed unexpectedly the bridge keeps the newest backup of the scene it had open (made every few minutes
 * while there were unsaved changes). Once per run of the app, on connecting: offer to open it.
 */
export async function offerRecovery() {
  if (asked || checking) return;
  checking = true;
  let offer: Offer | null = null;
  try {
    offer = (await bridge.request<{ offer: Offer | null }>('recovery.state')).offer;
  } catch {
    checking = false;
    return; // an older bridge
  }
  asked = true;
  checking = false;
  if (!offer) return;
  const when = new Date(offer.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const what = offer.scene ? `“${offer.scene.replace(/\.png$/i, '')}”` : 'the unsaved scene';
  const yes = await ask(
    `Studio closed before ${what} was saved. Open its backup from ${when}?\n\nIt opens in place of the scene now open in Studio. Saving it then saves over ${offer.scene ? 'that scene' : 'a new file'}, as usual. Not now: the backup stays in UserData/StudioEX/recovery.`,
    { title: 'Recover the scene', ok: 'Open the backup', cancel: 'Not now' },
  );
  try {
    if (yes) {
      await bridge.request('recovery.open');
      toast('Opening the backup…', 'info');
    } else await bridge.request('recovery.dismiss');
  } catch (e) {
    toast(String((e as Error)?.message ?? e), 'error');
  }
}
