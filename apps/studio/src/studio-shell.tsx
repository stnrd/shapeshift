// The phone boots this: the device link, the plugin loader, the navigator, and a recovery panel for
// when the Studio itself is broken. Everything the user knows as "the Studio" (welcome, chat,
// checkpoints, the Change button) is the `@studio` plugin, drawn into the 'chrome' slot
// (packages/host/studio-seed/plugins/@studio). The shell keeps the frame: the link, the loader,
// the screens, and the way back when the Studio itself is broken.
//
// Boot order (it matters):
//   1. the runtime, and `host` (the link) registered on it   createHostLink()
//   2. the bundled Studio (the "floor"), so an unpaired phone has an interface at once
//   3. the last good plugin set from the cache, then the host's state
//
// Only what must exist before any plugin code stays here: the link that delivers code, the loader
// that runs it, and the recovery panel below. An exported app builds studio-shell.export.tsx
// instead (Metro picks it in export builds).
import React, { useEffect } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STUDIO_PLUGIN, type HostService } from '@shapeshift/runtime';
import { createHostLink, emit, startStudio } from './host/service';
import { parsePairLink } from './platform/deeplink';
import { STUDIO_FLOOR } from './studio-floor.generated';
import { AppNavigator } from './ui/AppNavigator';

const { runtime, host, ready } = createHostLink();

/** Load the bundled Studio: what draws the phone before (or without) anything from the host. */
async function loadFloor() {
  await ready;
  const { hash, code } = STUDIO_FLOOR;
  const loaded = await runtime.loader.load(STUDIO_PLUGIN, code, hash);
  if (!loaded.ok) console.error('[shapeshift] the built-in Studio did not load:', loaded.error);
}

/**
 * The way back, drawn by the kernel itself: nothing registers the 'chrome' slot, or the Studio
 * threw while drawing (SlotBoundary shows this as the slot's fallback). Two buttons, and the
 * terminal's /rollback and /reset are behind them. If the Studio can't render, this can.
 */
function Recovery() {
  const insets = useSafeAreaInsets();
  const undo = () => host.undo();
  const restore = () => void loadFloor();
  return (
    <View style={[styles.recovery, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]} testID="studio-recovery">
      <Text style={styles.recoveryTitle}>The Studio didn’t load</Text>
      <Text style={styles.recoveryText}>Your app is still here. Undo the last change, or go back to the Studio that came with this app.</Text>
      <Pressable onPress={undo} style={styles.button} accessibilityRole="button" testID="studio-recovery-undo">
        <Text style={styles.buttonText}>Undo the last change</Text>
      </Pressable>
      <Pressable onPress={restore} style={styles.button} accessibilityRole="button" testID="studio-recovery-restore">
        <Text style={styles.buttonText}>Restore the built-in Studio</Text>
      </Pressable>
    </View>
  );
}

function Kernel() {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    void loadFloor().then(() => startStudio());
    // A pairing link from the OS: the Studio asks before it replaces a computer (nothing
    // listening means nothing happens: it is never applied silently).
    const open = (url: string | null | undefined) => {
      const link = parsePairLink(url);
      if (link) emit('pair-link', link);
    };
    void Linking.getInitialURL().then(open);
    const linkSub = Linking.addEventListener('url', (e) => open(e.url));
    const appSub = AppState.addEventListener('change', (st) => {
      if (st === 'active') host.wake();
    });
    return () => {
      linkSub.remove();
      appSub.remove();
    };
  }, []);
  return (
    <runtime.InsetsProvider insets={insets}>
      <View style={styles.fill}>
        <AppNavigator runtime={runtime} />
        {/* The Studio lives here: over the app, so the app keeps working underneath. */}
        <runtime.Slot name="chrome" fallback={<Recovery />} />
      </View>
    </runtime.InsetsProvider>
  );
}

export function Shell() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <Kernel />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#FFFFFF' },
  recovery: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#EDE9E2', paddingHorizontal: 24, gap: 12, justifyContent: 'center' },
  recoveryTitle: { fontSize: 18, fontWeight: '800', color: '#24221F' },
  recoveryText: { fontSize: 15, lineHeight: 21, color: '#24221F' },
  button: { backgroundColor: '#FFFFFF', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12 },
  buttonText: { fontSize: 15, fontWeight: '700', color: '#24221F' },
});
