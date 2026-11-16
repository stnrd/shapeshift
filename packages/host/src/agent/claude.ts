// Agent backend: Claude Code, through the Claude Agent SDK (@anthropic-ai/claude-agent-sdk, an
// optional dependency). Implements AgentBackend (./backend.ts).
//
// - Sessions are Claude Code sessions: the host picks the id up front, the first prompt creates it
//   and later prompts resume it.
// - Only the workspace's settings are loaded (settingSources: ['project']): its CLAUDE.md and
//   .claude/skills, not the person's own ~/.claude. Of the skills, only the workspace's are enabled
//   (not Claude Code's built-in ones).
// - Questions: Claude Code's AskUserQuestion tool, caught in canUseTool. The tool call waits until
//   the phone answers; the answer goes back as the tool's `answers`.
// - Rollback: the SDK's forkSession, up to the last message of the turn to keep.
// - Images: the prompt becomes one SDK user message with image blocks before the text.
// - Interrupt: the SDK's interrupt, and if the turn hasn't ended shortly after, an abort (which
//   stops the Claude Code process; the session's transcript is kept and later prompts resume it).
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question, QuestionValue } from '@shapeshift/protocol';
import { isEditTool, type AgentBackend, type AgentEvent, type BackendOptions, type PromptImage } from './backend.ts';
import { jsonState } from './state.ts';
import { channel } from './stream.ts';

const SKILLS = '.claude/skills';
/** How long an interrupt may take before the turn is aborted. */
const INTERRUPT_MS = 3000;

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk');
type SdkMessage = import('@anthropic-ai/claude-agent-sdk').SDKMessage;
type PermissionResult = import('@anthropic-ai/claude-agent-sdk').PermissionResult;
type SdkUserMessage = import('@anthropic-ai/claude-agent-sdk').SDKUserMessage;

/** The prompt as the SDK takes it: the text, or with images one user message (images first, then the text). */
export function promptInput(text: string, images: PromptImage[] = []): string | AsyncIterable<SdkUserMessage> {
  if (!images.length) return text;
  const message: SdkUserMessage = {
    type: 'user',
    parent_tool_use_id: null,
    message: {
      role: 'user',
      content: [
        ...images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mime, data: readFileSync(i.path).toString('base64') } })),
        { type: 'text' as const, text },
      ],
    },
  };
  return (async function* () {
    yield message;
  })();
}

interface AskInput {
  questions: { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }[];
}

/** AskUserQuestion's input as a Shapeshift question: one field per question, keyed by its text. */
export function askToQuestion(id: string, input: AskInput): Question {
  return {
    id,
    title: input.questions.length === 1 ? (input.questions[0]!.header ?? '') : 'Questions',
    fields: input.questions.map((q) => ({
      key: q.question,
      type: q.multiSelect ? 'multiselect' : 'string',
      ...(q.header && { title: q.header }),
      description: q.question,
      options: q.options.map((o) => ({ value: o.label, label: o.label, ...(o.description && { description: o.description }) })),
      custom: true,
    })),
  };
}

/** A Shapeshift answer as AskUserQuestion's `answers`: question text -> label(s). */
export const answersOf = (answer: Record<string, QuestionValue>) =>
  Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));

/** The file a Claude Code tool works on. */
const pathOf = (input: Record<string, unknown>) => [input.file_path, input.notebook_path, input.path].find((p): p is string => typeof p === 'string');

/** One SDK message as backend events (the text comes from the partial-message stream). */
export function mapClaudeMessage(m: SdkMessage): AgentEvent[] {
  if (m.type === 'stream_event' && !m.parent_tool_use_id) {
    const e = m.event as { type: string; delta?: { type: string; text?: string; thinking?: string } };
    if (e.type !== 'content_block_delta') return [];
    if (e.delta?.type === 'text_delta' && e.delta.text) return [{ type: 'text', delta: e.delta.text }];
    if (e.delta?.type === 'thinking_delta' && e.delta.thinking) return [{ type: 'reasoning', delta: e.delta.thinking }];
    return [];
  }
  if (m.type === 'assistant' && !m.parent_tool_use_id) {
    return (m.message.content as { type: string; name?: string; input?: Record<string, unknown> }[])
      .filter((b) => b.type === 'tool_use' && b.name !== 'AskUserQuestion')
      .map((b) => {
        const path = pathOf(b.input ?? {});
        return { type: 'tool', status: 'called', name: b.name!, edits: isEditTool(b.name), ...(path && { path }) };
      });
  }
  if (m.type === 'result') {
    return [{ type: 'usage', tokens: m.usage, cost: m.total_cost_usd }];
  }
  return [];
}

export async function createClaudeBackend({ bin, model, env, stateDir, log = () => {} }: BackendOptions): Promise<AgentBackend> {
  let sdk: Sdk;
  try {
    sdk = await import('@anthropic-ai/claude-agent-sdk');
  } catch {
    throw new Error('the Claude backend needs @anthropic-ai/claude-agent-sdk: pnpm add @anthropic-ai/claude-agent-sdk');
  }
  const sessions = jsonState<{ directory: string; started: boolean }>(join(stateDir, 'sessions.json'));
  const running = new Map<string, { q: { interrupt(): Promise<unknown> }; abort: AbortController; ended: Promise<void>; stopped: boolean }>();
  // Open questions: question id -> how to finish the waiting tool call.
  const open = new Map<string, (r: PermissionResult) => void>();

  const session = (id: string) => {
    const s = sessions.get(id);
    if (!s) throw new Error(`unknown Claude session ${id} (sessions are known from createSession or fork)`);
    return s;
  };

  const backend: AgentBackend = {
    name: 'claude',
    model,
    files: { instructions: 'CLAUDE.md', skills: SKILLS },
    images: true,

    async createSession({ directory }) {
      const id = randomUUID();
      sessions.set(id, { directory, started: false });
      return { id };
    },

    async *prompt(sessionId, text, images) {
      const s = session(sessionId);
      const events = channel<AgentEvent>();
      const abort = new AbortController();
      let ended!: () => void;
      const done = new Promise<void>((r) => (ended = r));
      const q = sdk.query({
        prompt: promptInput(text, images),
        options: {
          cwd: s.directory,
          abortController: abort,
          ...(s.started ? { resume: sessionId } : { sessionId }),
          ...(model && { model: model.id }),
          ...(bin && { pathToClaudeCodeExecutable: bin }),
          ...(env && { env: { ...process.env, ...env } }),
          settingSources: ['project'],
          skills: existsSync(join(s.directory, SKILLS)) ? readdirSync(join(s.directory, SKILLS)) : [],
          permissionMode: 'default', // every tool goes through canUseTool
          includePartialMessages: true,
          // Everything in the workspace is allowed (as with OpenCode); AskUserQuestion becomes a question.
          canUseTool: async (tool, input, { signal }) => {
            if (tool !== 'AskUserQuestion') return { behavior: 'allow', updatedInput: input };
            const id = randomUUID();
            events.push({ type: 'question', question: askToQuestion(id, input as unknown as AskInput) });
            return new Promise<PermissionResult>((resolve) => {
              const finish = (r: PermissionResult) => {
                open.delete(id);
                resolve(r);
              };
              open.set(id, (r) => finish(r.behavior === 'allow' ? { ...r, updatedInput: { ...input, ...r.updatedInput } } : r));
              signal.addEventListener('abort', () => finish({ behavior: 'deny', message: 'The turn was stopped.' }));
            });
          },
          stderr: (line) => log('claude: ' + line.trimEnd()),
        },
      });
      if (!s.started) sessions.set(sessionId, { ...s, started: true });
      const run = { q, abort, ended: done, stopped: false };
      running.set(sessionId, run);
      let last: string | undefined; // uuid of the last main-thread message: where a fork keeps up to
      let end: AgentEvent | undefined;
      void (async () => {
        try {
          for await (const m of q) {
            if ((m.type === 'assistant' || m.type === 'user') && !m.parent_tool_use_id && m.uuid) last = m.uuid;
            for (const ev of mapClaudeMessage(m)) events.push(ev);
            if (m.type === 'result') {
              // An interrupted turn ends with an error result.
              const failed = m.subtype !== 'success' || m.is_error;
              const error = m.subtype === 'success' ? (m.is_error ? m.result : undefined) : m.errors?.join('; ') || m.subtype;
              end = run.stopped
                ? { type: 'turn-end', outcome: 'interrupted', lastMessageId: last }
                : { type: 'turn-end', outcome: failed ? 'failed' : 'succeeded', error, lastMessageId: last };
            }
          }
        } catch (e) {
          end = { type: 'turn-end', outcome: run.stopped || /abort/i.test(String(e)) ? 'interrupted' : 'failed', error: String((e as Error).message ?? e), lastMessageId: last };
        } finally {
          events.push(end ?? { type: 'turn-end', outcome: 'interrupted', lastMessageId: last });
          events.end();
          ended();
        }
      })();
      try {
        for await (const ev of events) {
          yield ev;
          if (ev.type === 'turn-end') return;
        }
      } finally {
        running.delete(sessionId);
      }
    },

    async interrupt(sessionId) {
      const r = running.get(sessionId);
      if (!r) return;
      r.stopped = true;
      const wait = (ms: number) => new Promise<'timeout'>((res) => setTimeout(res, ms, 'timeout').unref());
      try {
        await Promise.race([r.q.interrupt(), wait(INTERRUPT_MS)]);
      } catch (e) {
        log('claude: interrupt failed, aborting: ' + e);
      }
      if ((await Promise.race([r.ended, wait(INTERRUPT_MS)])) === 'timeout') r.abort.abort();
    },

    async answer(_sessionId, questionId, answer) {
      const finish = open.get(questionId);
      if (!finish) throw new Error('that question is no longer open');
      finish({ behavior: 'allow', updatedInput: { answers: answersOf(answer) } });
    },

    async dismiss(_sessionId, questionId, message) {
      open.get(questionId)?.({ behavior: 'deny', message: message ?? 'The user dismissed the question; decide yourself.' });
    },

    async fork(sessionId, { upTo }) {
      const s = session(sessionId);
      const r = await sdk.forkSession(sessionId, { dir: s.directory, upToMessageId: upTo });
      sessions.set(r.sessionId, { directory: s.directory, started: true });
      return { id: r.sessionId };
    },
  };
  return backend;
}
