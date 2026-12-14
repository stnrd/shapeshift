// Turning a Studio app into a normal React Native app (docs/export.md). native-files.ts is pure
// functions; export.ts reads the project's git history and writes the exported project, with the
// host's compiler passed in.
export { exportProject, findStudioCode, STUDIO_MARKERS, type ExportedPlugin, type ExportOptions, type ExportResult } from './export.ts';
export {
  filterDependencies,
  nativeFiles,
  plistFile,
  selectPackages,
  STUDIO_APP,
  STUDIO_EXPORT_APP,
  type AppIdentity,
  type NativeFiles,
  type NativeFilesOptions,
  type NativeTarget,
} from './native-files.ts';
