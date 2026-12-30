// The Studio itself, as a plugin of the project it shows: the welcome and pairing screens, the
// Change button, the chat sheet, the checkpoints and the notifications. The phone boots a kernel
// (the link, the loader, the navigator and a two-button recovery panel) and loads this plugin, from
// the host or from the bundled floor; everything the user knows as "the Studio" is drawn here.
//
//   chrome       the overlay over the user's app: button, sheet, notification (or Welcome)
//   empty-home   what 'home' shows while no plugin registers it (onboarding)
//
// Editing this folder changes the Studio: the same compile, type check, test render, checkpoint,
// hot swap and undo as the user's own app. Two rules: it must keep the way back to the chat (the
// kernel's recovery panel is all that is left without it), and `ctx.host` is meant for here.
import type { Context } from 'cordis';
import { useHost } from '@shapeshift/runtime';
import { Chrome } from './Chrome';
import { handleHostEvent, handleSnapshot, type HostEvent } from './events';
import { bindHost } from './link';
import { Onboarding } from './screens/Onboarding';
import { openPairLink } from './pair-link';
import { bindStore, nextId, pushItem, resetState, showToast, syncHost } from './store';
import { t } from './i18n';

export { useHost };

export default {
  name: '@studio',
  inject: ['ui', 'host'],
  apply(ctx: Context) {
    // Before the slots: the store lives in the shell's (it survives an edit of this plugin) and
    // the link is what every action goes through.
    bindStore(ctx);
    bindHost(ctx.host);
    syncHost(ctx.host.state);
    // The demo host inside the app says what this plugin tells it to (its words, its language).
    ctx.host.setTexts(t);

    const host = ctx.host;
    // ctx.effect: the listeners go when this plugin does, so a hot swap doesn't leave a second
    // version drawing the same chat event.
    ctx.effect(() => host.on('state', (state) => syncHost(state)), 'studio:state');
    ctx.effect(() => host.on('chat', (ev) => handleHostEvent(ev as unknown as HostEvent)), 'studio:chat');
    ctx.effect(() => host.on('snapshot', (snapshot) => handleSnapshot(snapshot)), 'studio:snapshot');
    // What a /command run on the computer printed, as the terminal shows it.
    ctx.effect(() => host.on('command-reply', (m) => pushItem({ kind: 'output', id: nextId('o'), command: m.name, text: m.text, at: Date.now() })), 'studio:reply');
    ctx.effect(
      () =>
        host.on('pair-failed', ({ url, local }) =>
          showToast({
            tone: 'error',
            title: t('Can’t reach your computer'),
            detail: local
              ? t('{{url}} points at this phone. Start the host with --url ws://<your computer’s IP>:8787.', { url })
              : t('{{url}}. Check the address, the Wi-Fi network and that Shapeshift is running.', { url }),
            undo: false,
          }),
        ),
      'studio:pair-failed',
    );
    // Unpaired and wiped: the chat, the checkpoints and the pictures belonged to the pairing that
    // just went away.
    ctx.effect(() => host.on('reset', () => resetState()), 'studio:reset');
    // A shapeshift://pair link from the OS: never applied without the user saying yes (pair-link).
    ctx.effect(() => host.on('pair-link', (link) => openPairLink(link)), 'studio:pair-link');

    ctx.ui.add('chrome', Chrome);
    ctx.ui.add('empty-home', Onboarding);
  },
};
