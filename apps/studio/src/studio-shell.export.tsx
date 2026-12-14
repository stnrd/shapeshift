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

const started = (async () => {
  await core.data.ready;
  for (const p of plugins) {
    const fiber = core.root.plugin(p as any);
    names.set(fiber.uid, p.name);
  }
})();

export function Shell() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    started.then(() => setReady(true), (e: unknown) => console.error('[app] starting the plugins failed:', e));
  }, []);
  return <Root style={{ flex: 1 }}>{ready ? <AppNavigator runtime={core} /> : null}</Root>;
}
