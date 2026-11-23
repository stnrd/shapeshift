// Turning a Studio app into a normal React Native app (docs/export.md). Pure functions: the host
// gathers the inputs (compiler results, the plugin lock, shapeshift.json) and writes the output.
export {
  filterDependencies,
  nativeFiles,
  plistFile,
  selectPackages,
  STUDIO_APP,
  type AppIdentity,
  type NativeFiles,
  type NativeFilesOptions,
  type NativeTarget,
} from './native-files.ts';
