// The phone side of Shapeshift, used by the Studio: the plugin runtime (the core with Cordis
// root, slots and useData, plus the loader) and the device link to the host. No Node APIs.
//
// Plugins also import from '@shapeshift/runtime', but they get the plugin API (Slot,
// useShellState, useData, useNavigation, useParams) of the running runtime through the loader's
// require(), not this file.
export { createCore, type Core, type CoreHooks, type CoreOptions } from './core';
export { createLoader, type LoaderOptions } from './loader';
export {
  createRuntime,
  type ShapeshiftViewProps,
  type ViewSize,
  type Insets,
  type Loader,
  type Navigation,
  type Params,
  type Runtime,
  type RuntimeOptions,
  type ScreenInfo,
  type ScreenOptions,
  type ShellStore,
  type UiService,
} from './runtime';
export { createIdleHost, IDLE_HOST_STATE, type HostEvents, type HostService, type HostState } from './host';
// The plugin API by name, so code that is type-checked against this package (the Studio's own
// plugin, in the repo) sees what a plugin gets at runtime. On the phone a plugin never reaches this
// module: the loader's require() gives it the running runtime's API, and in an export Metro maps
// '@shapeshift/runtime' to plugin-api.ts (where these come from).
export { Slot, useData, useHost, useNavigation, useParams, useSafeAreaInsets, useShellState } from './plugin-api';
export {
  createData,
  isNewerDataError,
  memoryBackend,
  NEWER_DATA,
  NewerDataError,
  type Data,
  type DataBackend,
  type DataHandle,
  type DataOptions,
  type DataRecord,
  type MemoryBackend,
  type SetValue,
} from './data';
export {
  contentHash,
  createDeviceClient,
  sign,
  type DeviceClient,
  type DeviceClientOptions,
  type DeviceStatus,
  type DeviceStore,
  type LinkState,
  type Socket,
} from './device';
export {
  COMMANDS,
  IMAGE_MAX_COUNT,
  IMAGE_MAX_SIDE,
  IMAGE_TYPES,
  PROTOCOL,
  STUDIO_PLUGIN,
  isStudioPlugin,
  olderSide,
  parsePairLink,
  ROOT,
  bindCommands,
  matchCommands,
  parseCommand,
  summarize,
  type BoundCommand,
  type CheckpointInfo,
  type ChatEntry,
  type ChatEvent,
  type ChatImage,
  type ChatSnapshot,
  type CommandName,
  type CommandReply,
  type DeviceMessage,
  type History,
  type HostMessage,
  type LoaderEvent,
  type PairLink,
  type Reject,
  type NumberedEntry,
  type Summary,
  type Question,
  type QuestionField,
  type QuestionOption,
  type QuestionValue,
} from '@shapeshift/protocol';
