// The app's root, the same in the Studio and in an exported app. What sits inside it comes from
// ./studio-shell: the Studio (chat, pairing, the plugin loader), or in an export build
// studio-shell.export.tsx, which runs the app's plugins and nothing else (docs/export.md §4.3).
import React from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Shell } from './studio-shell';
import { color } from './theme';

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
});
