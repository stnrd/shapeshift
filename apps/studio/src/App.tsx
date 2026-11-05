// Shapeshift Studio: the wrapper (Pebble style) around the user's app. It renders the screens the
// plugins registered in a native stack (ui/AppNavigator.tsx, 'home' first), and on top of that the
// Studio-owned Change button, notification and the Chat / Checkpoints sheet. New users see the
// welcome screen until paired, and onboarding while their app is still empty.
import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, Linking, StatusBar, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { parsePairLink } from './platform/deeplink';
import { closeSheet, pair, showPairing, startStudio, useStudio, wake } from './state';
import { color } from './theme';
import { ChatView } from './ui/sheet/ChatView';
import { CheckpointsView } from './ui/sheet/CheckpointsView';
import { DraftProvider } from './ui/sheet/DraftContext';
import { AppNavigator } from './ui/AppNavigator';
import { ChangeButton, Sheet, SheetHeader, Toast } from './ui/components';
import { Welcome } from './ui/screens/Welcome';

function Shell() {
  const s = useStudio();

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
  if (!s.paired || s.pairing) {
    return (
      <View style={styles.fill}>
        <Welcome />
        <Toast s={s} />
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: s.appEmpty ? color.bg : '#FFFFFF' }]}>
      <View style={styles.fill}>
        <AppNavigator />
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

export default function App() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <StatusBar barStyle="dark-content" />
        <DraftProvider>
          <Shell />
        </DraftProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
});
