// The shell of an exported app starts every plugin it can: one that fails to start, or that has no
// default export, doesn't leave the app blank (studio-shell.export.tsx).
import React from 'react';
import { Text } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

const mockScreen = (text: string) => () => <Text>{text}</Text>;
jest.mock('../src/exported-plugins', () => ({
  Root: require('react-native').View,
  plugins: [
    ['nothing', undefined],
    ['throws', { name: 'throws', apply() { throw new Error('broken'); } }],
    ['home', { name: 'home', inject: ['ui'], apply: (ctx: any) => ctx.ui.screen('home', mockScreen('I am home')) }],
  ],
}));
jest.mock('../src/ui/AppNavigator', () => ({
  AppNavigator: ({ runtime }: any) => <runtime.Slot name="screen:home" />,
}));
jest.mock('../src/platform/data-storage', () => ({
  dataBackend: { load: async () => ({}), save: () => {}, remove: () => {} },
}));

it('shows the home screen although other plugins fail to start', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { Shell } = require('../src/studio-shell.export');
  let app!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    app = TestRenderer.create(<Shell />);
    await new Promise<void>((r) => setTimeout(r, 50));
  });
  const said = error.mock.calls.map((c) => c.join(' ')).join('\n');
  error.mockRestore();
  expect(JSON.stringify(app.toJSON())).toContain('I am home');
  expect(said).toMatch(/\[app\] nothing failed to start/);
  expect(said).toMatch(/\[app\] throws failed to start/);
  act(() => app.unmount());
});
