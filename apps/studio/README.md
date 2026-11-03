# Shapeshift Studio

The phone app: plain React Native 0.88.1 (no Expo), Hermes `260318099.0.5`, the same versions as
`spikes/runtime-proto`. It renders whatever plugins the host pushes into `<Slot name="screen:home">`,
plus a Studio-owned chat overlay and pairing screen that plugins can't touch.

## Layout

| File | What |
|---|---|
| `App.tsx` | the shell: home slot + empty state, chat overlay, pairing screen, deep link, foreground → reconnect |
| `src/studio.ts` | runtime + device client, chat transcript and link state for the UI, `pair` / `sendChat` / `undo` |
| `src/ChatOverlay.tsx` | floating chat: streamed replies, status (working / checking / fixing / undoing / reconnecting), undo |
| `src/PairingScreen.tsx` | host URL + one-time code |
| `src/deeplink.ts` | `shapeshift://pair?url=…&token=…` (what the QR code will carry) |
| `src/storage.ts` | AsyncStorage v3: `shapeshift-device` (secret, code cache) and `shapeshift-data` (`useData`) |
| `src/fingerprint.ts` | Studio fingerprint; must match `shapeshift.json` / `STUDIO_FINGERPRINT` in `bin/shapeshift.js` |
| `src/proto.d.ts` | types for the prototype modules |
| `metro.config.js` | maps `@shapeshift/proto/*` to `../spikes/runtime-proto/src/*` (runtime.js, data.js, device.js are shared, not copied) |
| `babel.config.js` | adds the class `static {}` transform: cordis uses it and the RN preset doesn't lower it |

## Run it on the simulator

```sh
# 1. host (in spikes/runtime-proto); prints a pairing link
npm run serve

# 2. app
cd studio
npm install && (cd ios && pod install)    # first time
npx react-native start                    # Metro, in its own terminal
npx react-native run-ios                  # builds and launches

# 3. pair: paste the link `serve` printed
xcrun simctl openurl booted "shapeshift://pair?url=ws%3A%2F%2Flocalhost%3A8787&token=…"
```

Then open Chat and ask for something ("make me a pushup counter"). On the host terminal, `say <text>`
starts a turn as if typed in the app, `undo` rolls back the last turn, `pair` prints a new code.

The host and simulator are on the same Mac, so `ws://localhost:8787` needs no tunnel and no ATS
exception (`NSAllowsLocalNetworking`). For a remote host see the options in the working document;
production needs `wss://` + pinning (`docs/security.md`).
