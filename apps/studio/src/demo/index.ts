// Demo mode: the Studio without a computer, for App Review and for a first look. The phone pairs
// with a host inside the app (host.ts) at DEMO_URL; that is the whole of it. /unpair leaves it.
import { deviceStore } from '../platform/storage';
import { createDemoHost } from './host';
import { demoScript } from './script';

export const DEMO_URL = 'demo://shapeshift';
/** The demo host takes any pairing code. */
export const DEMO_TOKEN = 'demo';

export const isDemoUrl = (url: string) => url === DEMO_URL;

// One host per app process (kept on globalThis like the device client, see state/connection.ts):
// it outlives the sockets, so a reconnect carries on where it was.
const hot = ((globalThis as any).__shapeshiftDemo ??= {}) as { host?: ReturnType<typeof createDemoHost> };

export const connectDemo = () => (hot.host ??= createDemoHost({ script: demoScript, store: deviceStore })).connect();

/** The demo's first message, in the UI's language: Welcome queues it when the demo starts. */
export const demoOpening = () => demoScript.opening();
