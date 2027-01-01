// The Studio, as a plugin: the chrome the user edits. It owns the phone's frame and puts the
// user's app inside it with <AppView/>, then draws the change button, the chat / checkpoints
// sheet and the notification over it. Welcome replaces the app view until the phone is paired;
// onboarding shows while the app has no home screen yet.
//
// Why a plugin: the plugin tier is the only part of Shapeshift that changes running UI without
// shipping a new binary, so editing the Studio becomes the ordinary say it, see it, undo it flow.
// Two versions of this folder on the phone at once would be two app trees, so the `chrome` slot
// shows only its newest entry (CHROME in packages/runtime/src/core.ts).
//
// What it may not do (docs/studio-as-a-plugin.md §6): import a package the binary keeps for the
// Studio alone (i18next, react-native-safe-area-context, @react-navigation, the image picker).
// Insets come from the kernel (useSafeAreaInsets from @shapeshift/runtime), the language from
// ./i18n, the device link from ctx.studio, and the app's screens from <AppView/>.
import React, { useEffect } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { AppView } from '@shapeshift/runtime';
import type { Context } from 'cordis';
import { ChangeButton, Sheet, SheetHeader, Toast } from './components';
import { parsePairLink } from './platform/deeplink';
import { Onboarding } from './screens/Onboarding';
import { Welcome } from './screens/Welcome';
import { ChatView } from './sheet/ChatView';
import { CheckpointsView } from './sheet/CheckpointsView';
import { DraftProvider } from './sheet/DraftContext';
import { bind, closeSheet, openPairLink, showPairing, useStudio } from './state';
import { color } from './theme';

function Studio() {
  const s = useStudio();

  // A pairing link (shapeshift://pair?…) opened from outside: whoever made the link decides what
  // runs in this app from then on, so openPairLink asks before it replaces a computer.
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      const link = parsePairLink(url);
      if (link) void openPairLink(link);
    };
    void Linking.getInitialURL()
      .then(handle)
      .catch((e: unknown) => console.warn('[shapeshift] reading the first deep link failed', e));
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
  }, []);

  if (!s.ready) return <View style={[styles.fill, { backgroundColor: color.bg }]} />;
  if (!s.paired || s.pairing) {
    return (
      <View style={[styles.fill, { backgroundColor: color.bg }]}>
        <Welcome />
        <Toast s={s} />
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      {/* The user's app: the kernel's navigator, mounted here, so the chrome decides where it goes.
          An app with no home screen yet gets onboarding in its place, inside the same frame: the
          chat has to open from there too (the demo starts empty and opens the chat itself). */}
      <View style={styles.fill}>
        {s.appEmpty ? <Onboarding /> : <AppView />}
      </View>
      {/* Always shown, onboarding included: it is the way back to the chat once the sheet is closed. */}
      <ChangeButton s={s} />
      <Sheet open={s.sheet.open} onClose={closeSheet} header={<SheetHeader s={s} onClose={closeSheet} />}>
        {s.sheet.tab === 'chat' ? <ChatView s={s} onPair={() => showPairing(true)} /> : <CheckpointsView s={s} />}
      </Sheet>
      {/* Last, so the notification is on top of everything, the open sheet included. */}
      <Toast s={s} />
    </View>
  );
}

/** The chrome inside the chat's draft provider, which outlives a swap of the chrome itself. */
function Chrome() {
  return (
    <DraftProvider>
      <Studio />
    </DraftProvider>
  );
}

/**
 * The plugin. The kernel starts this before any code arrives and keeps it loaded through an app
 * switch and a reset; a version the host sends replaces it until it crashes, and then the loader
 * rolls back to this one.
 */
export default {
  name: 'studio',
  inject: ['ui', 'studio'],
  apply(ctx: Context) {
    ctx.ui.add('chrome', Chrome);
    // The link's state and its chat events, into the store the screens read (and back out again
    // when this version is disposed).
    ctx.effect(() => bind(ctx), 'studio:link');
  },
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
