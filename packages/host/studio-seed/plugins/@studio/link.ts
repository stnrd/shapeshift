// The link as the Studio holds it: `ctx.host`, as apply() got it. Module scope, so a component or
// an action can reach the protocol without threading it through props; the components read the
// link's *state* with useHost() from '@shapeshift/runtime', which re-renders on changes.
import type { HostService } from '@shapeshift/runtime';

let host: HostService | null = null;

/** Called once by apply(), before anything renders or runs. */
export function bindHost(next: HostService) {
  host = next;
}

/** The link, or null before apply() (a lone render of a component in a test). */
export const getHost = (): HostService | null => host;
