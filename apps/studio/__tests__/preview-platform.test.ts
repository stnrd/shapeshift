import * as ReactNative from 'react-native';
import { withPlatformPreview, type PreviewOS } from '../src/state/preview-platform';

it('overrides only the platform OS and selection seen by plugins', () => {
  const actual = ReactNative.Platform.OS;
  let os: PreviewOS = 'ios';
  const wrapped = withPlatformPreview(ReactNative, () => os);

  expect(wrapped.Platform.OS).toBe('ios');
  expect(wrapped.Platform.select({ ios: 'apple', android: 'robot', default: 'other' })).toBe('apple');
  os = 'android';
  expect(wrapped.Platform.OS).toBe('android');
  expect(wrapped.Platform.select({ ios: 'apple', android: 'robot', default: 'other' })).toBe('robot');
  expect(wrapped.Platform.select({ android: 'robot', default: 'other' })).toBe('robot');
  expect(wrapped.Platform.Version).toBe(ReactNative.Platform.Version);
  expect(wrapped.View).toBe(ReactNative.View);
  expect(ReactNative.Platform.OS).toBe(actual);
});

it('uses native and default fallbacks for the previewed platform', () => {
  let os: PreviewOS = 'ios';
  const wrapped = withPlatformPreview(ReactNative, () => os);
  expect(wrapped.Platform.select({ android: 'robot', native: 'shared', default: 'other' })).toBe('shared');
  expect(wrapped.Platform.select({ android: 'robot', default: 'other' })).toBe('other');
  os = 'android';
  expect(wrapped.Platform.select({ ios: 'apple', native: 'shared', default: 'other' })).toBe('shared');
  expect(wrapped.Platform.select({ ios: 'apple', default: 'other' })).toBe('other');
});

it('keeps the override when module helpers copy the exports', () => {
  const fake = { Platform: { OS: 'ios', select: () => undefined }, View: 'View' } as unknown as typeof ReactNative;
  let os: PreviewOS = 'ios';
  const wrapped = withPlatformPreview(fake, () => os);
  const copied = { ...wrapped };
  os = 'android';
  expect(copied.Platform.OS).toBe('android');
  expect(copied.Platform.select({ ios: 'apple', android: 'robot' })).toBe('robot');
  expect(copied.View).toBe('View');
});
