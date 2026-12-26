// The host side of Shapeshift (Node): the device link server with git checkpoints, the chat bridge
// to a coding agent, crash feedback and the CLI. The compiler and pre-checks are in packages/engine.
export { createHost, type CheckpointResult, type Host, type HostEvent, type HostOptions, type Phone, type ProjectConfig, type RollbackResult } from './host.ts';
export { readCheckpoints, readHistory } from './checkpoints.ts';
export { checkpointHistory, type Checkpoint, type HistoryResult } from './history.ts';
export { createChat, type Chat, type ChatEmit, type ChatOptions, type TurnResult } from './chat.ts';
export { openProjects, prepareProject, type Project, type Projects } from './projects.ts';
export {
  CompileError,
  compilePlugin,
  contentHash,
  DEFAULT_SHARED,
  ImportError,
  isNativePackage,
  lowerForHermes,
  packageName,
  type CompiledPlugin,
  type CompileOptions,
  type NativeManifest,
  type Pipeline,
} from '@shapeshift/engine';
export { sign } from './crypto.ts';
export { createFeedback, errorTemplate, rnApis, signatureOf, summarize, type Feedback, type FeedbackProblem, type FeedbackReport } from './feedback.ts';
export type { AgentBackend, AgentEvent, AgentFiles, AgentModel, BackendOptions, TurnEnd } from './agent/backend.ts';
export { createOpenCodeBackend } from './agent/opencode.ts';
export { createBackend, HARNESSES, isHarness, parseModel, type Harness, type HarnessName } from './agent/registry.ts';
export { HostError, type HostErrorCode } from './errors.ts';
export { NATIVE_MANIFEST, nativeModulesOf, pairLink, startHost, type ProjectInfo, type RunningEvent, type RunningHost, type StartOptions } from './serve.ts';
export { STUDIO_FINGERPRINT } from '@shapeshift/protocol';
