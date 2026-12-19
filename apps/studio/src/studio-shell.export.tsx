// The shell of an exported app (docs/export.md §4.3): Metro builds this file instead of
// ./studio-shell.tsx when SHAPESHIFT_TARGET=export. It runs the app's plugins on the runtime core,
// imported statically: no chat, pairing, device link or loader, so none of that is in the bundle.
import React, { useEffect, useState } from 'react';
import * as ReactNative from 'react-native';
import * as cordis from 'cordis';
import { createCore } from '@shapeshift/runtime/core';
import { bindPluginApi } from '@shapeshift/runtime/plugin-api';
import { plugins, Root } from './exported-plugins';
import { dataBackend } from './platform/data-storage';
import { AppNavigator } from './ui/AppNavigator';

const names = new Map<number | null, string>();

const core = createCore({
  React,
  ReactNative,
  cordis,
  storage: dataBackend,
  hooks: {
    emit: () => {},
    pluginOf: (fiber) => names.get(fiber.uid),
    hashOf: () => undefined,
    // The slot shows its fallback; there is no host to tell and no older version to go back to.
    onError: (fiber, error) => console.error(`[app] ${names.get(fiber.uid) ?? 'a plugin'} crashed:`, error),
  },
});
bindPluginApi(core);

// One plugin that can't start doesn't keep the others, or the app, from starting.
const started = (async () => {
  try {
    await core.data.ready;
  } catch (e) {
    console.error('[app] reading the saved data failed:', e);
  }
  for (const [name, plugin] of plugins) {
    let fiber: ReturnType<typeof core.root.plugin> | undefined;
    try {
      fiber = core.root.plugin(plugin as any);
      names.set(fiber.uid, name);
      await fiber;
    } catch (e) {
      console.error(`[app] ${name} failed to start:`, e);
      await fiber?.dispose();
    }
  }
})();

export function Shell() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    started.then(() => setReady(true));
  }, []);
  return <Root style={{ flex: 1 }}>{ready ? <AppNavigator runtime={core} /> : null}</Root>;
}
