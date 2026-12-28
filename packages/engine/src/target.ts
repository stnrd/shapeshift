// What the engine has to know about the technology that draws the interface. One implementation:
// packages/target-react-native. A second one will probably change this, so it's not a public API yet.
import type { NativeManifest } from './compiler.ts';

export interface Target {
  id: string;
  /** Modules the app that runs the code provides; left as require(). */
  shared: readonly string[];
  /** How npm packages are resolved (esbuild's mainFields and conditions). */
  mainFields: readonly string[];
  conditions: readonly string[];
  /** Whether the npm package in this folder has native code, so it only works when it's in the app's binary. */
  isNative(packageDir: string): boolean;
  /** One source file to JavaScript that the app's engine runs, still with import and export. */
  transform(file: { path: string; source: string }, nativeManifest: NativeManifest): Promise<string>;
  /** Last step, on the bundled code. Must keep every line where it is (the source map is made before it). */
  finish(code: string): Promise<string>;
  /** For the type check. */
  types(): {
    /** A .d.ts file with what the runtime offers the code. */
    env: string;
    /** Module name -> its declarations, for the modules the app provides (tsconfig `paths`). */
    paths: Record<string, string[]>;
  };
  /** For cards (card.ts), when the target can show them. */
  card?: {
    /** A .d.ts file with what the runtime offers a card. */
    env: string;
    /** The plugin (TSX) that shows the default export of `source` as the card `name`. Its props are the global type CardProps. */
    entry(name: string, source: string): string;
  };
  /**
   * For the test render: a script that sets globalThis.ShapeshiftPrecheck.precheck(TestInput), which
   * resolves to a TestRender (problem.ts). Made when it's missing or old, which can take a while.
   */
  testBundle(): Promise<string>;
}
