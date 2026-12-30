// Demo mode: the Studio without a computer, for App Review and for a first look. The phone pairs
// with a host inside the app (host.ts) at DEMO_URL; that is the whole of it. /unpair leaves it.
import { deviceStore } from '../platform/storage';
import { createDemoHost } from './host';
import { demoScript, type TextFn } from './script';

export const DEMO_URL = 'demo://shapeshift';
/** The demo host takes any pairing code. */
export const DEMO_TOKEN = 'demo';

export const isDemoUrl = (url: string) => url === DEMO_URL;

/** The interface of a demo host (host.ts). */
export type DemoHost = ReturnType<typeof createDemoHost>;

// One host per app process (kept on globalThis like the device client, see host/service.ts): it
// outlives the sockets, so a reconnect carries on where it was.
const hot = ((globalThis as any).__shapeshiftDemo ??= {}) as { host?: DemoHost; script?: ReturnType<typeof demoScript>; texts: TextFn };

// The demo says what the Studio plugin told it to say, in the user's language: the plugin hands the
// link its t() (ctx.host.setTexts, and startDemo), so the words stay with the rest of the UI. A
// phone that restarts into the demo has no plugin yet when it connects: it gets English until the
// plugin applies, which is when it says these words again.
const scriptOf = () => (hot.script ??= demoScript(hot.texts));

/** The Studio's t(), for the demo host's words. */
export const setDemoTexts = (t: TextFn) => {
  hot.texts = t;
};

export const connectDemo = () => (hot.host ??= createDemoHost({ script: scriptOf(), store: deviceStore })).connect();

/** The demo's first message, in the UI's language: the chat queues it when the demo starts. */
export const demoOpening = () => scriptOf().opening();
