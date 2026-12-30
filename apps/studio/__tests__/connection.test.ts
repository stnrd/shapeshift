// What the Studio tells the device client and does with what it hears (state/connection.ts), with
// the client itself and the phone's storage replaced.
import * as ReactNative from 'react-native';
import type { DeviceClientOptions } from '@shapeshift/runtime';
import { link, runtime, startStudio } from '../src/state/connection';

let mockOptions: DeviceClientOptions;
jest.mock('@shapeshift/runtime', () => ({
  ...jest.requireActual('@shapeshift/runtime'),
  createDeviceClient: (o: DeviceClientOptions) => {
    mockOptions = o;
    return { paired: false, boot: async () => [], connect: jest.fn(), close: jest.fn() };
  },
}));
jest.mock('../src/platform/native', () => ({ nativeModules: {} }));
// The chrome is the binary's, not the link's: this test is about the link.
jest.mock('../src/builtin-plugins', () => ({ builtinPlugins: {} }));
jest.mock('../src/demo', () => ({ isDemoUrl: () => false, connectDemo: jest.fn() }));
jest.mock('../src/platform/storage', () => ({
  deviceStore: { get: async () => null, set: async () => {} },
  dataBackend: { load: () => ({ 'w/gone/data:x': '{"v":1,"data":1}', 'w/kept/data:x': '{"v":1,"data":2}' }), save: () => {}, remove: () => {} },
}));

/** Start as a new app process on `platform`. */
async function start(platform: Record<string, unknown> = { OS: 'ios', isPad: false }) {
  const { Platform } = ReactNative;
  const was = { OS: Object.getOwnPropertyDescriptor(Platform, 'OS')!, isPad: Object.getOwnPropertyDescriptor(Platform, 'isPad'), constants: Object.getOwnPropertyDescriptor(Platform, 'constants')! };
  for (const [k, value] of Object.entries(platform)) Object.defineProperty(Platform, k, { value, configurable: true });
  try {
    delete (globalThis as any).__shapeshiftStudio.starting;
    await startStudio();
  } finally {
    for (const [k, d] of Object.entries(was)) if (d) Object.defineProperty(Platform, k, { ...d, configurable: true });
  }
}

it.each([
  ['iPhone', { OS: 'ios', isPad: false }],
  ['iPad', { OS: 'ios', isPad: true }],
  ['Pixel 9', { OS: 'android', constants: { Model: 'Pixel 9' } }],
])('tells the host it is an %s', async (name, platform) => {
  await start(platform);
  expect(mockOptions.name).toBe(name);
});

it('keeps what the host can do', async () => {
  await start();
  mockOptions.onFeatures!(['rollback']);
  expect(link.state().hostFeatures).toEqual(['rollback']);
});

it('deletes the app data of a project that was deleted on the host, and only that', async () => {
  await start();
  await mockOptions.onProjectDeleted!('gone');
  runtime.data.setScope('gone');
  expect(runtime.data.record('x')).toBeNull();
  runtime.data.setScope('kept');
  expect(runtime.data.record('x')?.data).toBe(2);
});
