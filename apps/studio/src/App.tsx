// The app's root, the same in the Studio and in an exported app. What sits inside it comes from
// ./studio-shell: the Studio (chat, pairing, the plugin loader), or in an export build
// studio-shell.export.tsx, which runs the app's plugins and nothing else (docs/export.md §4.3).
// The gesture handler's root view is in the shells: an exported app has it only when a plugin
// uses react-native-gesture-handler.
import React from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Shell } from './studio-shell';
import { color } from './theme';

export default function App() {
  return (
    <SafeAreaProvider style={styles.fill}>
      <StatusBar barStyle="dark-content" />
      <Shell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
});
