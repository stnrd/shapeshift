// Tests assert the English texts, whatever language the machine running them is set to.
require('./src/i18n').default.changeLanguage('en');

// The image picker is a native module; tests that pick an image set what it returns.
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(async () => ({ didCancel: true })),
  launchCamera: jest.fn(async () => ({ didCancel: true })),
}));
