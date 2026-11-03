// Shapeshift Studio: the wrapper (Pebble style) around the user's app. It renders whatever the
// plugins registered as the home screen (<Slot name="screen:home">), and on top of that the
// Studio-owned Change button, notification and the Chat / Checkpoints sheet. New users see the
// welcome screen until paired, and onboarding while their app is still empty.
import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, Linking, StatusBar, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { parsePairLink } from './platform/deeplink';
import { closeSheet, pair, runtime, showPairing, startStudio, useStudio, wake } from './state';
import { color } from './theme';
import { ChatView } from './ui/sheet/ChatView';
import { CheckpointsView } from './ui/sheet/CheckpointsView';
import { ChangeButton, Sheet, SheetHeader, Toast } from './ui/components';
import { Onboarding } from './ui/screens/Onboarding';
import { Welcome } from './ui/screens/Welcome';

const { Slot } = runtime;

function Shell() {
  const s = useStudio();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    startStudio();
    const handle = (url: string | null | undefined) => {
      const link = parsePairLink(url);
      if (link) pair(link.url, link.token);
    };
    Linking.getInitialURL().then(handle);
    const linkSub = Linking.addEventListener('url', (e) => handle(e.url));
    const appSub = AppState.addEventListener('change', (st) => {
      if (st === 'active') wake();
    });
    return () => {
      linkSub.remove();
      appSub.remove();
    };
  }, []);

  if (!s.ready) {
    return (
      <View style={[styles.fill, styles.center]}>
        <ActivityIndicator color={color.accent} />
      </View>
    );
  }
  if (!s.paired || s.pairing) return <Welcome />;

  return (
    <View style={[styles.fill, { backgroundColor: s.appEmpty ? color.bg : '#FFFFFF' }]}>
      <View style={[styles.fill, !s.appEmpty && { paddingTop: insets.top }]}>
        <Slot name="screen:home" fallback={<Onboarding />} />
      </View>
      {/* After "start fresh" the app is empty again, but the checkpoints must stay reachable. */}
      {!s.appEmpty || s.checkpoints.length ? <ChangeButton s={s} /> : null}
      <Toast s={s} />
      <Sheet open={s.sheet.open} onClose={closeSheet} header={<SheetHeader s={s} onClose={closeSheet} />}>
        {s.sheet.tab === 'chat' ? <ChatView s={s} onPair={() => showPairing(true)} /> : <CheckpointsView s={s} />}
      </Sheet>
    </View>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <StatusBar barStyle="dark-content" />
        <Shell />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
});
