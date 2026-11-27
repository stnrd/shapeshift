// Tests assert the English texts, whatever language the machine running them is set to.
require('./src/i18n').default.changeLanguage('en');

// The image picker is a native module; tests that pick an image set what it returns.
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(async () => ({ didCancel: true })),
  launchCamera: jest.fn(async () => ({ didCancel: true })),
}));

// Pasting images: the input is a TextInput with an onPaste prop, and nitro-image (which scales
// pasted images) is native too. Tests that paste an image set what loadFromFileAsync returns.
jest.mock('@mattermost/react-native-paste-input', () => ({
  __esModule: true,
  default: require('react-native').TextInput,
}));
jest.mock('react-native-nitro-image', () => ({
  Images: { loadFromFileAsync: jest.fn() },
}));
