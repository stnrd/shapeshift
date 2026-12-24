// The interface every coding-agent harness implements, so the host never talks to a specific one
// directly. Adapters: OpenCode (./opencode.ts), Claude Code (./claude.ts), Codex (./codex.ts), pi
// (./pi.ts) and Vibe (./vibe.ts); ./registry.ts creates one by name (`shapeshift --agent <name>`).
//
// An adapter hides what differs between harnesses:
//   - events: text, tool calls (with the file they touch) and the end of a turn, in one shape
//   - rollback: fork({ upTo }) gives a session that ends where an earlier turn ended, natively or
//     by replaying the conversation into a new session (./replay.ts)
//   - questions: optional; without them AGENTS.md tells the agent to ask in its reply
//   - files: which instructions file and skills folder the harness reads in the project
//   - images: passed with the prompt where the harness takes them (`images: true`); otherwise the
//     prompt names the files and the agent opens them with its read tool (chat.ts)
import type { Question, QuestionValue, TurnErrorCode } from '@shapeshift/protocol';

/** An image the user attached to the message (attachments.ts). */
export interface PromptImage {
  /** Absolute path to the saved image. */
  path: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
}

export type AgentEvent =
  /** Assistant text, streamed. */
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  /**
   * A tool call. `path`: the file it reads or writes, when it has one (relative to the project or
   * absolute). `edits`: it changes files (write, edit, patch).
   */
  | { type: 'tool'; name: string; status: 'called' | 'success' | 'error'; path?: string; edits?: boolean; error?: unknown }
  | { type: 'usage'; tokens: unknown; cost: unknown }
  /** The agent asks the user something; the turn waits until answer() or dismiss(). */
  | { type: 'question'; question: Question }
  | TurnEnd;

export interface TurnEnd {
  type: 'turn-end';
  outcome: 'succeeded' | 'failed' | 'interrupted';
  error?: string | undefined;
  /** Set when the harness says why in a way the host understands. */
  errorCode?: TurnErrorCode | undefined;
  /** Where the conversation is after this turn, for fork({ upTo }). Opaque; stored in the checkpoint. */
  lastMessageId?: string | undefined;
}

export interface AgentModel {
  providerID: string;
  id: string;
}

/** Where a harness reads its instructions and skills, relative to the project. */
export interface AgentFiles {
  /** e.g. AGENTS.md (OpenCode, Codex, pi) or CLAUDE.md (Claude Code). */
  instructions: string;
  /** A folder of <skill>/SKILL.md. */
  skills: string;
}

export interface AgentBackend {
  readonly name: string;
  readonly model?: AgentModel | undefined;
  readonly files: AgentFiles;
  createSession(o: { directory: string }): Promise<{ id: string }>;
  /** Takes images with the prompt (the model sees them). Without it, `images` is never passed. */
  readonly images?: boolean;
  /** One turn. Ends with a `turn-end` event. */
  prompt(sessionId: string, text: string, images?: PromptImage[]): AsyncIterable<AgentEvent>;
  interrupt(sessionId: string): Promise<void>;
  /** Answer an open question (field key -> value); the waiting turn carries on. Only with `dismiss`. */
  answer?(sessionId: string, questionId: string, answer: Record<string, QuestionValue>): Promise<void>;
  /** Drop an open question; `message` tells the agent why (e.g. what the user said instead). */
  dismiss?(sessionId: string, questionId: string, message?: string): Promise<void>;
  /**
   * A session with the conversation up to and including `upTo` (a TurnEnd.lastMessageId of this
   * session). May return the same session when nothing came after `upTo`.
   */
  fork(sessionId: string, o: { upTo: string }): Promise<{ id: string }>;
  close?(): Promise<void>;
}

/** What every adapter's create function takes. */
export interface BackendOptions {
  /** The harness binary, when not the default one. */
  bin?: string | undefined;
  model?: AgentModel | undefined;
  /** The project the agent works in (sessions are created for it). */
  project: string;
  /** Where the adapter may keep its own state (sessions, transcripts). Inside the project's .shapeshift/. */
  stateDir: string;
  env?: Record<string, string>;
  log?: (msg: string) => void;
}

/** Tool names that change files, across harnesses: write, edit, multiedit, patch, apply_patch, Write, Edit, ... */
export const isEditTool = (name: string | undefined) => /write|edit|patch/i.test(name ?? '');
