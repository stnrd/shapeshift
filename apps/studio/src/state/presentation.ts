// TEMPORARY (until §10 phase 3): what the Studio on screen needs from the link, kept in the store
// the kernel still draws from. The chrome is not a plugin yet, so somebody has to turn the link's
// state and its raw chat events into chat items, progress and toasts; today that is this file plus
// events.ts. Phase 3 moves both into the chrome plugin, and it is deleted.
import { t } from '../i18n';
import { link, startStudio } from './connection';
import { handleHostEvent, handleSnapshot, type HostEvent } from './events';
import { dismissToast, getState, resetState, showToast, update } from './store';

// Pairing feedback: if the computer can't be reached (wrong address, host not running, other
// network), say so once per attempt. The client keeps retrying in the background, so it still
// pairs if the host comes up; the error goes away when it connects.
const PAIR_TIMEOUT_MS = 8000;
let pairTimer: ReturnType<typeof setTimeout> | null = null;
let pairErrorShown = false;
let outcomeHandled = false; // the pairing attempt's outcome is reported once, whatever comes next
let following = false;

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

/** The link's state, in the store the kernel's UI reads. */
function sync() {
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

/** Follow the link: called once, when the shell starts. */
export function followStudio() {
  if (following) return;
  following = true;
  link.subscribe(sync);
  link.onEvent((e, at) => handleHostEvent(e as unknown as HostEvent, at));
  link.onSnapshot((s) => handleSnapshot(s));
  sync();
}

/** Pair with a computer at `url` with a one-time code, and watch how it goes. */
export async function pair(url: string, token: string) {
  await startStudio();
  if (pairTimer) clearTimeout(pairTimer);
  pairErrorShown = false;
  outcomeHandled = false;
  if (getState().toast?.tone === 'error') dismissToast();
  update({ rejected: null, pairing: false, pairingTo: url });
  pairTimer = setTimeout(pairingFailed, PAIR_TIMEOUT_MS);
  await link.pair(url, token);
}

/** Unpair the phone: the link forgets everything, the screen goes back to the Welcome screen. */
export async function unpairPhone() {
  await link.unpair();
  resetState();
  sync(); // the store starts from the initial state again; the link's state is what is true now
}
