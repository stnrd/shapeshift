// Entry of the pre-check bundle (build.ts): RN's startup globals first, then the smoke runner.
import './native/globals.js';
import { precheck } from './smoke.ts';

(globalThis as { ShapeshiftPrecheck?: unknown }).ShapeshiftPrecheck = { precheck };
