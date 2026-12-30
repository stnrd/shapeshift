// What the chrome does with the link: mirrors what it knows into the store the screens read, turns
// the host's raw chat events into chat items (events.ts), and reports how a pairing went.
//
// Called from the plugin's apply(), so everything here is re-done on every swap; what it keeps
// lives in ctx.ui.store (state/store.ts) and is the same store across a swap.
import type { StudioLink, UiService } from '@shapeshift/runtime';
import { t } from '../i18n';
import { openSheet, queueMessage } from './actions';
import { handleHostEvent, handleSnapshot, type HostEvent } from './events';
import { getLink, setLink } from './link';
import { bindShell, dismissToast, getState, showToast, update } from './store';

// Pairing feedback: if the computer can't be reached (wrong address, host not running, other
// network), say so once per attempt. The link keeps retrying in the background, so it still pairs
// if the host comes up; the error goes away when it connects.
const PAIR_TIMEOUT_MS = 8000;

let pairTimer: ReturnType<typeof setTimeout> | null = null;
let pairErrorShown = false;
let outcomeHandled = false; // the pairing attempt's outcome is reported once, whatever comes next

function endPairing() {
  if (pairTimer) clearTimeout(pairTimer);
  pairTimer = null;
  outcomeHandled = true;
  update({ pairingTo: null });
}

function pairingFailed() {
  const url = getState().pairingTo;
  if (!url || pairErrorShown) return;
  pairErrorShown = true;
  outcomeHandled = true;
  const local = /\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  showToast({
    tone: 'error',
    title: t('Can’t reach your computer'),
    detail: local
      ? t('{{url}} points at this phone. Start the host with --url ws://<your computer’s IP>:8787.', { url })
      : t('{{url}}. Check the address, the Wi-Fi network and that Shapeshift is running.', { url }),
    undo: false,
  });
}

/** The link's state, in the store the screens read. */
function sync(link: StudioLink) {
  const s = link.state();
  const st = getState();
  if (st.pairingTo && !outcomeHandled) {
    if (s.link === 'connected') {
      endPairing();
      if (st.toast?.tone === 'error') dismissToast();
    } else if (s.link === 'rejected') {
      endPairing();
      showToast({ tone: 'error', title: t('Your computer didn’t accept this phone'), detail: t('Get a new code with 2 (pair) in the menu on your computer.'), undo: false });
    } else if (s.link === 'disconnected') {
      pairingFailed();
    }
  }
  update({
    ready: s.ready,
    paired: s.paired,
    url: s.url,
    link: s.link,
    everConnected: s.everConnected,
    rejected: s.rejected,
    hostFeatures: [...s.hostFeatures],
    hostCommands: [...s.hostCommands],
    checkpoints: [...s.checkpoints],
    currentId: s.currentId,
    undoId: s.undoId,
    aiConsent: s.aiConsent,
    appEmpty: s.appEmpty,
  });
}

/**
 * Pair with the computer at `url` with a one-time code, and watch how it goes. Returns at once:
 * everything after this follows the link's state (sync).
 */
export function pair(url: string, token: string) {
  if (pairTimer) clearTimeout(pairTimer);
  pairErrorShown = false;
  outcomeHandled = false;
  if (getState().toast?.tone === 'error') dismissToast();
  update({ rejected: null, pairing: false, pairingTo: url });
  pairTimer = setTimeout(pairingFailed, PAIR_TIMEOUT_MS);
  void getLink().pair(url, token);
}

/** The demo: a computer inside the app, so the first look needs no setup. Its opening message is
 *  queued in the chat, which sends it once connected and the user allowed messages to the AI. */
export async function startDemo() {
  openSheet('chat');
  await getLink().startDemo();
  const first = getLink().opening();
  if (first) queueMessage(first);
}

/**
 * Follow the link: mirror its state, take its chat events, and remember how to pair. Returns a
 * function that stops doing all of it (the plugin was swapped or disposed).
 */
export function bind(ctx: { ui: Pick<UiService, 'store'>; studio: StudioLink }): () => void {
  const link = ctx.studio;
  bindShell(ctx.ui);
  setLink(link);
  const off = [link.subscribe(() => sync(link)), link.onEvent((e, at) => handleHostEvent(e as unknown as HostEvent, at)), link.onSnapshot((s) => handleSnapshot(s))];
  sync(link);
  return () => {
    for (const stop of off) stop();
    if (pairTimer) clearTimeout(pairTimer);
    pairTimer = null;
  };
}
