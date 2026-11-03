// The interface every agent backend implements, so the host never talks to a specific coding agent
// directly. OpenCode (./opencode.ts) is the first; our own hosted agent API can replace it later.

export type AgentEvent =
  /** Assistant text, streamed. */
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool'; name: string | undefined; status: 'called' | 'success' | 'error'; input?: Record<string, unknown>; error?: unknown }
  | { type: 'usage'; tokens: unknown; cost: unknown }
  | TurnEnd;

export interface TurnEnd {
  type: 'turn-end';
  outcome: 'succeeded' | 'failed' | 'interrupted' | (string & {});
  error?: string | undefined;
  userMessageId?: string;
  lastMessageId?: string | undefined;
}

export interface AgentMessage {
  id: string;
  type: string;
  text?: string | undefined;
}

export interface AgentModel {
  providerID: string;
  id: string;
}

export interface AgentBackend {
  readonly name: string;
  readonly model?: AgentModel;
  createSession(o: { directory: string; model?: AgentModel }): Promise<{ id: string }>;
  /** One turn. Ends with a `turn-end` event. */
  prompt(sessionId: string, text: string): AsyncIterable<AgentEvent>;
  interrupt(sessionId: string): Promise<void>;
  /** New session with only the messages before `before`. */
  fork(sessionId: string, o?: { before?: string }): Promise<{ id: string }>;
  /** Oldest first. */
  messages(sessionId: string): Promise<AgentMessage[]>;
  close?(): Promise<void>;
}
