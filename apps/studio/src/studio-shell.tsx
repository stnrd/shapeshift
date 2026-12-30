// The kernel around the Studio: the runtime and the device link, the app's navigator, and one slot
// for the chrome. Everything the user sees of the Studio itself (chat, checkpoints, pairing, the
// change button, the toast) is a plugin now — `plugins/studio`, started from the binary
// (packages/studio-plugin). This file is what cannot be a plugin: it delivers plugin code, so it
// exists before any plugin runs.
//
//   AppProvider      holds the app's tree; the chrome mounts it with <AppView/>
//   InsetsProvider   the phone's insets, for a plugin component outside a screen
//   <Slot name={CHROME}>  the chrome; its fallback is the bare app plus the pill that restarts it
//
// Nothing in here is agent-editable: if every plugin is broken, this still boots, still shows the
// app, and still offers the way back (§1 of docs/studio-as-a-plugin.md).
import React, { useCallback, useEffect } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { deviceLocale } from '@shapeshift/studio-plugin/i18n';
import { CHROME } from '@shapeshift/runtime';
import { link, runtime, startStudio, wake } from './state/connection';
import { AppNavigator } from './ui/AppNavigator';
import { KERNEL_ACCENT, KERNEL_BG, KERNEL_INK, KERNEL_RAISED } from './ui/palette';

// Where the app's navigation state is kept: the chrome can crash and come back, and the user should
// still be on the screen they were on.
const navState = () => runtime.root.ui.store<{ at: unknown }>('app:nav', { at: null });

/**
 * Tells the link whether the app has a home screen yet, so the chrome shows onboarding instead of
 * an empty frame. The kernel watches it, not the chrome: a chrome that crashed before it rendered
 * the app must still learn that the app is no longer empty once a version of it comes back.
 */
function AppEmpty() {
  const screens = runtime.useScreens();
  const empty = !screens.some((s) => s.name === 'home');
  useEffect(() => link.setAppEmpty(empty), [empty]);
  return null;
}

/**
 * What is left when the chrome is missing or crashed: the app, and one button that starts the
 * built-in Studio again. It lives in the slot's fallback, so it appears exactly when the chrome is
 * gone, and never over a working Studio.
 */
function BareApp() {
  const insets = useSafeAreaInsets();
  const restart = useCallback(() => {
    void runtime.restartBuiltin('studio').catch((e: unknown) => console.warn('[shapeshift] restarting the Studio failed', e));
  }, []);
  const dutch = deviceLocale().toLowerCase().startsWith('nl');
  return (
    <View style={styles.fill}>
      <runtime.AppView />
      <Pressable accessibilityRole="button" onPress={restart} style={[styles.pill, { top: insets.top + 12 }]} testID="shapeshift-restart-studio">
        <Text style={styles.pillText}>{dutch ? 'Start de Studio opnieuw' : 'Restart the Studio'}</Text>
      </Pressable>
    </View>
  );
}

export function Shell() {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    startStudio();
    // Back in the foreground / on a new network: reconnect now instead of after the backoff.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
    });
    return () => sub.remove();
  }, []);

  // Stable identity: AppView calls this, and a new function each render would re-render the app
  // tree on every scroll of the chat (the navigator is memoized, but the element is new).
  const render = useCallback(
    () => <AppNavigator runtime={runtime} initialState={navState().get().at} onStateChange={(state) => navState().set({ at: state })} />,
    [],
  );

  return (
    <GestureHandlerRootView style={styles.fill}>
      <runtime.AppProvider render={render}>
        <runtime.InsetsProvider insets={insets}>
          <AppEmpty />
          <runtime.Slot name={CHROME} fallback={<BareApp />} />
        </runtime.InsetsProvider>
      </runtime.AppProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: KERNEL_BG },
  pill: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: KERNEL_RAISED,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    shadowColor: KERNEL_INK,
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  pillText: { color: KERNEL_ACCENT, fontSize: 14, fontWeight: '700' },
});
