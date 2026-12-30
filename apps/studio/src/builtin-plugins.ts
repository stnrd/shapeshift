// The plugins this binary ships: the Studio's own chrome. One source, two build paths — Metro
// imports it here for the binary, and the host copies packages/studio-plugin/src into the project
// as plugins/studio, where it can be edited like an app (§4.5 of docs/studio-as-a-plugin.md).
//
// Kept in its own file so the device link (state/connection.ts) can be loaded and tested without
// pulling the whole UI in.
import { STUDIO_PLUGIN } from '@shapeshift/runtime';
import studioPlugin from '@shapeshift/studio-plugin';

export const builtinPlugins: Record<string, object> = { [STUDIO_PLUGIN]: studioPlugin };
