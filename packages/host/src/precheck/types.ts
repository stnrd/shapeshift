// Shapes shared by the pre-checks (Node side) and the smoke runner (bundled, no Node APIs).

export interface PrecheckProblem {
  kind: string;
  message: string;
  plugin?: string | undefined;
  slot?: string;
  file?: string;
  line?: number;
  col?: number;
  code?: string;
  /** 'first render', 'onPress on Pressable#3.onPress', ... */
  during?: string;
  module?: string;
  importer?: string;
}

export interface SmokeResult {
  ok: boolean;
  problems: PrecheckProblem[];
  /** Slot -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  ms: number;
}

export interface PrecheckResult {
  ok: boolean;
  problems: PrecheckProblem[];
  screens: Record<string, string>;
  nativeCalls: string[];
  ms: { total: number; types: number; render: number };
}
