// Agent backend: OpenAI Codex, through the Codex SDK (@openai/codex-sdk, an optional dependency;
// it runs `codex exec --experimental-json`). Implements AgentBackend (./backend.ts).
//
// - Codex reads AGENTS.md and the skills in .agents/skills.
// - It writes files itself, sandboxed to the workspace, and never asks for approval.
// - Questions: Codex has no question tool; AGENTS.md tells it to ask in its reply.
// - Rollback: Codex can't fork a thread, so a fork is a new thread that starts with the
//   conversation so far (./replay.ts).
import { join } from 'node:path';
import { type AgentBackend, type AgentEvent, type BackendOptions } from './backend.ts';
import { replayStore } from './replay.ts';

type Sdk = typeof import('@openai/codex-sdk');
type ThreadEvent = import('@openai/codex-sdk').ThreadEvent;

/**
 * One Codex event as backend events. Codex sends whole items, not deltas: `seen` keeps how much of
 * each message was already passed on, so the text still streams as deltas.
 */
export function mapCodexEvent(ev: ThreadEvent, seen: Map<string, number>): AgentEvent[] {
  if (ev.type === 'item.started' || ev.type === 'item.updated' || ev.type === 'item.completed') {
    const item = ev.item;
    switch (item.type) {
      case 'agent_message': {
        const from = seen.get(item.id) ?? 0;
        // A second message in one turn starts on a new paragraph.
        const sep = from === 0 && [...seen].some(([id, n]) => id !== item.id && n > 0) ? '\n\n' : '';
        seen.set(item.id, item.text.length);
        return item.text.length > from ? [{ type: 'text', delta: sep + item.text.slice(from) }] : [];
      }
      case 'reasoning':
        return ev.type === 'item.completed' ? [{ type: 'reasoning', delta: item.text }] : [];
      case 'file_change':
        // Reported once, when the patch is applied (or not).
        return item.changes.flatMap((c) => [
          { type: 'tool', status: 'called', name: 'patch', edits: true, path: c.path } as AgentEvent,
          { type: 'tool', status: item.status === 'completed' ? 'success' : 'error', name: 'patch', path: c.path } as AgentEvent,
        ]);
      case 'command_execution':
        if (ev.type === 'item.started') return [{ type: 'tool', status: 'called', name: 'shell' }];
        if (ev.type === 'item.completed') return [{ type: 'tool', status: item.status === 'failed' ? 'error' : 'success', name: 'shell' }];
        return [];
      case 'mcp_tool_call':
        return ev.type === 'item.started' ? [{ type: 'tool', status: 'called', name: item.tool }] : [];
      default:
        return [];
    }
  }
  if (ev.type === 'turn.completed') return [{ type: 'usage', tokens: ev.usage, cost: undefined }];
  return [];
}

export async function createCodexBackend({ bin, model, env, stateDir, log = () => {} }: BackendOptions): Promise<AgentBackend> {
  let sdk: Sdk;
  try {
    sdk = await import('@openai/codex-sdk');
  } catch {
    throw new Error('the Codex backend needs @openai/codex-sdk: pnpm add @openai/codex-sdk');
  }
  const codex = new sdk.Codex({ ...(bin && { codexPathOverride: bin }), ...(env && { env: { ...(process.env as Record<string, string>), ...env } }) });
  const store = replayStore(join(stateDir, 'sessions'));
  const running = new Map<string, AbortController>();

  const backend: AgentBackend = {
    name: 'codex',
    model,
    files: { instructions: 'AGENTS.md', skills: '.agents/skills' },
    images: true,

    async createSession({ directory }) {
      return { id: store.create(directory).id };
    },

    async *prompt(sessionId, text, images = []) {
      const s = store.get(sessionId);
      const options = {
        workingDirectory: s.directory,
        sandboxMode: 'workspace-write' as const,
        approvalPolicy: 'never' as const,
        skipGitRepoCheck: true,
        ...(model && { model: model.id }),
      };
      const thread = s.native ? codex.resumeThread(s.native, options) : codex.startThread(options);
      const abort = new AbortController();
      running.set(sessionId, abort);
      const seen = new Map<string, number>();
      let reply = '';
      let outcome: 'succeeded' | 'failed' | 'interrupted' = 'failed';
      let error: string | undefined;
      try {
        // Images as local_image inputs next to the text; the text names their paths too, so a
        // conversation replayed after a rollback still refers to them.
        const input = store.input(s, text);
        const { events } = await thread.runStreamed(
          images.length ? [{ type: 'text', text: input }, ...images.map((i) => ({ type: 'local_image' as const, path: i.path }))] : input,
          { signal: abort.signal },
        );
        for await (const ev of events) {
          if (ev.type === 'thread.started') store.save(Object.assign(s, { native: ev.thread_id }));
          else if (ev.type === 'turn.completed') outcome = 'succeeded';
          else if (ev.type === 'turn.failed') error = ev.error.message;
          else if (ev.type === 'error') error = ev.message;
          for (const out of mapCodexEvent(ev, seen)) {
            if (out.type === 'text') reply += out.delta;
            yield out;
          }
        }
      } catch (e) {
        if (abort.signal.aborted) outcome = 'interrupted';
        else error = String((e as Error).message ?? e);
        log('codex: ' + (error ?? 'interrupted'));
      } finally {
        running.delete(sessionId);
      }
      s.turns.push({ user: text, reply });
      store.save(s);
      yield { type: 'turn-end', outcome, error, lastMessageId: store.marker(s) };
    },

    async interrupt(sessionId) {
      running.get(sessionId)?.abort();
    },

    async fork(sessionId, { upTo }) {
      return { id: store.fork(sessionId, upTo).id };
    },
  };
  return backend;
}
