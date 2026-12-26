// What the smoke runner (bundled, no Node APIs) reports to the pre-checks (Node side).
import type { Problem } from '../problem.ts';

export interface SmokeResult {
  ok: boolean;
  problems: Problem[];
  /** Slot -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  ms: number;
}
