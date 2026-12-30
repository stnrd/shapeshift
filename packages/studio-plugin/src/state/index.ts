// The chrome's state and what its screens can do, as the UI uses them. Everything here is plugin
// code: a broken version is rolled back by the loader, and the kernel's fallback shows the pill.
export * from './actions';
export { bind, pair, startDemo } from './bind';
export { openPairLink } from './pair-link';
export { getLink, useLinkState } from './link';
export { dismissToast, useStudio, ROOT_ID } from './store';
export type { Checkpoint, Item, PickedImage, Progress, SentImage, Step, StudioState, Tab, Toast } from './store';
export type { Summary } from './summary';
