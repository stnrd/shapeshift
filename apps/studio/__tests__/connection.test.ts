// What the Studio tells the device client and does with what it hears (state/connection.ts), with
// the client itself and the phone's storage replaced.
import * as ReactNative from 'react-native';
import type { DeviceClientOptions } from '@shapeshift/runtime';
import { previewAppAs, runtime, startStudio } from '../src/state/connection';
import { dismissToast, getState } from '../src/state/store';

let mockOptions: DeviceClientOptions;
jest.mock('@shapeshift/runtime', () => ({
  ...jest.requireActual('@shapeshift/runtime'),
  createDeviceClient: (o: DeviceClientOptions) => {
    mockOptions = o;
    return { paired: false, boot: async () => [], connect: jest.fn(), close: jest.fn() };
  },
}));
jest.mock('../src/platform/native', () => ({ nativeModules: {} }));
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
  expect(getState().hostFeatures).toEqual(['rollback']);
});

it('deletes the app data of a project that was deleted on the host, and only that', async () => {
  await start();
  await mockOptions.onProjectDeleted!('gone');
  runtime.data.setScope('gone');
  expect(runtime.data.record('x')).toBeNull();
  runtime.data.setScope('kept');
  expect(runtime.data.record('x')?.data).toBe(2);
});

it('reloads plugin code for the preview without emitting loader events', async () => {
  const other = ReactNative.Platform.OS === 'ios' ? 'android' : 'ios';
  const code = `
    const { Platform } = require('react-native');
    function Home() { return null; }
    module.exports = { name: 'preview', inject: ['ui'], apply(ctx) {
      globalThis.__previewValue = Platform.select({ ios: 'ios', android: 'android', default: 'other' });
      ctx.ui.screen('home', Home);
    } };
  `;
  await runtime.data.ready;
  await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.loader.load('preview', code, 'preview-hash');
  const onEvent = jest.fn();
  const previousOnEvent = runtime.loader.onEvent;
  runtime.loader.onEvent = onEvent;
  const count = runtime.loader.events.length;
  try {
    expect(await previewAppAs(other)).toBe(true);
    expect(getState().previewPlatform).toBe(other);
    expect((globalThis as any).__previewValue).toBe(other);
    expect(onEvent).not.toHaveBeenCalled();
    expect(runtime.loader.events).toHaveLength(count);
  } finally {
    runtime.loader.onEvent = previousOnEvent;
    await previewAppAs('device');
    await runtime.loader.unload('preview');
    delete (globalThis as any).__previewValue;
    dismissToast();
  }
});

it('restores the previous preview when the other platform branch fails', async () => {
  const other = ReactNative.Platform.OS === 'ios' ? 'android' : 'ios';
  const code = `
    const { Platform } = require('react-native');
    function Home() { return null; }
    module.exports = { name: 'preview', inject: ['ui'], apply(ctx) {
      if (Platform.OS === '${other}') throw new Error('unsupported preview');
      ctx.ui.screen('home', Home);
    } };
  `;
  await runtime.data.ready;
  await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.loader.load('preview', code, 'preview-hash');
  const onEvent = jest.fn();
  const previousOnEvent = runtime.loader.onEvent;
  runtime.loader.onEvent = onEvent;
  const count = runtime.loader.events.length;
  try {
    expect(await previewAppAs(other)).toBe(false);
    expect(getState().previewPlatform).toBe('device');
    expect(runtime.loader.current.get('preview')?.hash).toBe('preview-hash');
    expect(getState().toast?.title).toBe('That preview didn’t work. Your app is unchanged.');
    expect(onEvent).not.toHaveBeenCalled();
    expect(runtime.loader.events).toHaveLength(count);
  } finally {
    runtime.loader.onEvent = previousOnEvent;
    await previewAppAs('device');
    await runtime.loader.unload('preview');
    dismissToast();
  }
});
