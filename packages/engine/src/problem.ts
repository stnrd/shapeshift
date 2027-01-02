/** Something wrong with the code, from the compiler or a check. No Node APIs in this file: the test render uses it too. */
export interface Problem {
  /** 'type', 'render', 'raw-text', 'not-installed', 'syntax', ... */
  kind: string;
  message: string;
  plugin?: string | undefined;
  slot?: string | undefined;
  file?: string | undefined;
  line?: number;
  col?: number;
  code?: string;
  /** 'first render', 'onPress on Pressable#3.onPress', ... */
  during?: string;
  module?: string;
  importer?: string;
}

/** What the test render gets. */
export interface TestInput {
  plugins: { name: string; code: string }[];
  /** Render these instead of the plugins' slots: a view of one of the plugins, with these props and the names of its actions. */
  views?: { name: string; props: Readonly<Record<string, unknown>>; actions: string[] }[];
}

/** What the test render reports. */
export interface TestRender {
  ok: boolean;
  problems: Problem[];
  /** Slot -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  /** The actions the views called, with their input. */
  actionCalls?: { name: string; input: unknown }[];
  ms: number;
}
