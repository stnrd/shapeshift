// The Studio around the user's app: the Change button, the Chat / Checkpoints sheet and the
// notification, or the Welcome screen until the phone is paired. It draws over the app the kernel's
// navigator shows underneath (this plugin's slot is an overlay), so the app keeps working while
// these are on screen.
import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useHost } from '@shapeshift/runtime';
import { closeSheet, showPairing, useStudio } from './state';
import { color } from './theme';
import { ChangeButton, Sheet, SheetHeader, Toast } from './components';
import { ChatView } from './sheet/ChatView';
import { CheckpointsView } from './sheet/CheckpointsView';
import { DraftProvider } from './sheet/DraftContext';
import { Welcome } from './screens/Welcome';

export function Chrome() {
  const s = useStudio();
  // The link's own state (never what a chat event said): ready, paired.
  const host = useHost();

  if (!host.ready) {
    return (
      <View style={[styles.overlay, styles.loading]}>
        <ActivityIndicator color={color.accent} />
      </View>
    );
  }
  if (!host.paired || s.pairing) {
    return (
      <DraftProvider>
        <View style={[styles.overlay, styles.screen]}>
          <Welcome />
          <Toast s={s} />
        </View>
      </DraftProvider>
    );
  }

  return (
    <DraftProvider>
      <View style={styles.overlay} pointerEvents="box-none">
        {/* Always shown, onboarding included: it is the way back to the chat once the sheet is closed. */}
        <ChangeButton s={s} />
        <Sheet open={s.sheet.open} onClose={closeSheet} header={<SheetHeader s={s} onClose={closeSheet} />}>
          {s.sheet.tab === 'chat' ? <ChatView s={s} onPair={() => showPairing(true)} /> : <CheckpointsView s={s} />}
        </Sheet>
        {/* Last, so the notification is on top of everything, the open sheet included. */}
        <Toast s={s} />
      </View>
    </DraftProvider>
  );
}

const styles = StyleSheet.create({
  // Over the app: touches go through to it except where a button, the sheet or a toast is.
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  screen: { backgroundColor: color.bg },
  loading: { alignItems: 'center', justifyContent: 'center', backgroundColor: color.bg },
});
