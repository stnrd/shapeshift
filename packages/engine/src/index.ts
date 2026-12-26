// The engine: source code in, checked code out. It knows nothing of projects' history, agents,
// phones or the network; the host (packages/host) is one user of it.
//
//   @shapeshift/engine            the compiler
//   @shapeshift/engine/precheck   the type check and test render (apart, because it loads more)
export {
  CompileError,
  compilePlugin,
  DEFAULT_SHARED,
  ImportError,
  isNativePackage,
  lowerForHermes,
  packageName,
  type CompiledPlugin,
  type CompileOptions,
  type NativeManifest,
  type Pipeline,
} from './compiler.ts';
export { contentHash } from './hash.ts';
