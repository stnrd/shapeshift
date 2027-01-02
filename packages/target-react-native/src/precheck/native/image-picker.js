// react-native-image-picker, mocked for the smoke test. The real package is a TurboModule that
// opens the photo library or the camera. Here: nothing is picked (the user cancels), and the calls
// are recorded, so a screen that opens the picker shows the cancel path and nothing hangs.
import { calls } from './modules.js'

const pick = (name) => (options) => {
  calls.push('image-picker.' + name)
  // The real one resolves with didCancel for a user who backs out.
  return Promise.resolve({ didCancel: true, options })
}

export const imagePicker = {
  __esModule: true,
  launchImageLibrary: pick('launchImageLibrary'),
  launchCamera: pick('launchCamera'),
  default: { launchImageLibrary: pick('launchImageLibrary'), launchCamera: pick('launchCamera') },
}
