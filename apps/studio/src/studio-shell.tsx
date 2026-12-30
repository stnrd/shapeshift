// The Studio around the user's app: the one place where the Studio-only parts come in (chat,
// pairing, checkpoints, the device link and the plugin loader). It renders the screens the plugins
// registered (AppNavigator, 'home' first), and on top of that the Studio-owned Change button,
// notification and the Chat / Checkpoints sheet. New users see the welcome screen until paired,
// and onboarding while their app is still empty.
//
// An exported app builds studio-shell.export.tsx instead (Metro picks it in export builds),
// so nothing this file imports ends up in it. Keep Studio-only imports
// here: the rest of the app (App.tsx, ui/AppNavigator.tsx) is shared with the export.
import React, { useEffect } from 'react';
import { ActivityIndicator, AppState, Linking, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { parsePairLink } from './platform/deeplink';
import { closeSheet, followStudio, openPairLink, runtime, setAppEmpty, showPairing, startStudio, useStudio, wake } from './state';
import { color } from './theme';
import { ChatView } from './ui/sheet/ChatView';
import { CheckpointsView } from './ui/sheet/CheckpointsView';
import { DraftProvider } from './ui/sheet/DraftContext';
import { AppNavigator } from './ui/AppNavigator';
import { ChangeButton, Sheet, SheetHeader, Toast } from './ui/components';
import { Onboarding } from './ui/screens/Onboarding';
import { Welcome } from './ui/screens/Welcome';

function Studio() {
  const s = useStudio();

  useEffect(() => {
    followStudio();
    startStudio();
    const handle = (url: string | null | undefined) => {
      const link = parsePairLink(url);
      if (link) void openPairLink(link);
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
        <AppNavigator runtime={runtime} EmptyHome={Onboarding} appEmpty={s.appEmpty} onEmptyChange={setAppEmpty} />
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

export function Shell() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <DraftProvider>
        <Studio />
      </DraftProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
});
