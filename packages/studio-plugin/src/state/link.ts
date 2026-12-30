// The link the chrome talks to: `ctx.studio`, handed in by the plugin's apply(). A stub until then,
// so a component rendered on its own (a test, a pre-check) still works and simply does nothing.
import { useSyncExternalStore } from 'react';
import { createStubLink, type StudioLink, type StudioLinkState } from '@shapeshift/runtime';

let current: StudioLink = createStubLink();

export const getLink = (): StudioLink => current;

export function setLink(link: StudioLink) {
  current = link;
}

/** The link's state, re-rendering when it changes. */
export function useLinkState(): StudioLinkState {
  return useSyncExternalStore(
    (fn) => current.subscribe(fn),
    () => current.state(),
  );
}
