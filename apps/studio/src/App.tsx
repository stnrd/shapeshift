// The app's root, the same in the Studio and in an exported app. What sits inside it comes from
// ./studio-shell: the Studio (the link, the loader, the navigator and the recovery panel, with the
// Studio's own plugin drawing on top), or in an export build studio-shell.export.tsx, which runs
// the app's plugins and nothing else.
// The gesture handler's root view is in the shells: an exported app has it only when a plugin
// uses react-native-gesture-handler. White is what the Studio's own theme is not: that theme
// belongs to the Studio plugin (packages/host/studio-seed), not to the kernel.
import React from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Shell } from './studio-shell';

export default function App() {
  return (
    <SafeAreaProvider style={styles.fill}>
      <StatusBar barStyle="dark-content" />
      <Shell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#FFFFFF' },
});
