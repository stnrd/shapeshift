// Tests assert the English texts, whatever language the machine running them is set to. The Studio's
// texts (and its language) live in its own plugin: packages/host/studio-seed/plugins/@studio/i18n.
require('../../packages/host/studio-seed/plugins/@studio/i18n').setLanguage('en');

// The image picker is a native module; tests that pick an image set what it returns.
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(async () => ({ didCancel: true })),
  launchCamera: jest.fn(async () => ({ didCancel: true })),
}));
