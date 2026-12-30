// The Studio's state and actions, as the UI uses them. None of this is agent-editable: if every
// plugin is broken, the chat, undo, checkpoints and pairing still work.
export * from './actions';
export { DEFAULT_URL, runtime, startStudio, wake } from './connection';
export { followStudio, pair, unpairPhone } from './presentation';
export type { HostEvent } from './events';
export { openPairLink } from './pair-link';
export { dismissToast, useStudio, ROOT_ID } from './store';
export type { Checkpoint, Item, PickedImage, Progress, SentImage, Step, StudioState, Tab, Toast } from './store';
export type { Summary } from './summary';
