// Tests assert the English texts, whatever language the machine running them is set to.
require('../../packages/studio-plugin/src/i18n').setLanguage('en');

// The image picker is a native module; the kernel's pickImages reads it, and tests that pick an
// image set what it returns.
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(async () => ({ didCancel: true })),
  launchCamera: jest.fn(async () => ({ didCancel: true })),
}));
