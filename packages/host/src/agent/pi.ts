// Agent backend: pi (@mariozechner/pi-coding-agent), driven over its RPC mode: `pi --mode rpc`,
// JSON commands on stdin, responses and events on stdout. Implements AgentBackend (./backend.ts).
//
// - One pi process for the workspace, started at the first session; a session is pi's session file.
// - pi reads AGENTS.md from the workspace. Skills: only the workspace's .pi/skills (--no-skills turns
//   off the person's own ~/.pi and ~/.agents skills; --skill adds ours back).
// - Questions: pi has no question tool; AGENTS.md tells it to ask in its reply.
// - Rollback: pi's own fork, at the user message right after the turn to keep.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isEditTool, type AgentBackend, type AgentEvent, type BackendOptions } from './backend.ts';
import { channel, jsonLines } from './stream.ts';

const SKILLS = '.pi/skills';

interface PiMessage {
  role: string;
  stopReason?: string;
  errorMessage?: string;
}

/** One pi event as backend events. `agent_end` (the end of the prompt) is handled by the caller. */
export function mapPiEvent(ev: any): AgentEvent[] {
  switch (ev.type) {
    case 'message_update': {
      const d = ev.assistantMessageEvent;
      if (d?.type === 'text_delta' && d.delta) return [{ type: 'text', delta: d.delta }];
      if (d?.type === 'thinking_delta' && d.delta) return [{ type: 'reasoning', delta: d.delta }];
      return [];
    }
    case 'tool_execution_start': {
      const path = ev.args?.path ?? ev.args?.file_path;
      return [{ type: 'tool', status: 'called', name: ev.toolName, edits: isEditTool(ev.toolName), ...(typeof path === 'string' && { path }) }];
    }
    case 'tool_execution_end':
      return [{ type: 'tool', status: ev.isError ? 'error' : 'success', name: ev.toolName }];
    case 'message_end':
      return ev.message?.role === 'assistant' && ev.message.usage ? [{ type: 'usage', tokens: ev.message.usage, cost: ev.message.usage.cost?.total }] : [];
    default:
      return [];
  }
}

/** How a prompt ended, from agent_end's messages: the last assistant message's stop reason. */
export function piOutcome(messages: PiMessage[] = []): { outcome: 'succeeded' | 'failed' | 'interrupted'; error?: string } {
  const last = messages.filter((m) => m.role === 'assistant').at(-1);
  if (last?.stopReason === 'aborted') return { outcome: 'interrupted' };
  if (last?.stopReason === 'error') return { outcome: 'failed', error: last.errorMessage ?? 'pi stopped with an error' };
  return { outcome: 'succeeded' };
}

export async function createPiBackend({ bin = 'pi', model, env, workspace, stateDir, log = () => {} }: BackendOptions): Promise<AgentBackend> {
  let proc: ChildProcess | null = null;
  let directory: string | null = null;
  let seq = 0;
  const pending = new Map<string, { resolve: (data: any) => void; reject: (e: Error) => void }>();
  let onEvent: ((ev: any) => void) | null = null;
  let active: string | null = null; // the session file pi has open

  function start(dir: string) {
    directory = dir;
    // Our skills only: the person's own (~/.pi/agent/skills, ~/.agents/skills) stay out.
    const skills = existsSync(join(dir, SKILLS)) ? readdirSync(join(dir, SKILLS)).map((s) => join(dir, SKILLS, s)) : [];
    const args = ['--mode', 'rpc', '--session-dir', join(stateDir, 'sessions'), '--no-skills', ...skills.flatMap((s) => ['--skill', s])];
    if (model) args.push('--provider', model.providerID, '--model', model.id);
    const child = spawn(bin, args, { cwd: dir, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    proc = child;
    proc.on('error', (e) => log('pi: ' + e.message));
    proc.on('exit', (code) => {
      log(`pi exited (${code})`);
      if (proc !== child) return; // replaced (createSession in another directory): the new one's requests aren't ours
      for (const p of pending.values()) p.reject(new Error(`pi exited (${code})`));
      pending.clear();
      onEvent?.({ type: 'agent_end', messages: [{ role: 'assistant', stopReason: 'error', errorMessage: `pi exited (${code})` }] });
      proc = null;
    });
    proc.stderr!.on('data', (d) => log('pi: ' + String(d).trimEnd()));
    jsonLines(
      proc.stdout!,
      (msg) => {
        if (msg.type === 'response') {
          const p = pending.get(msg.id);
          if (!p) return;
          pending.delete(msg.id);
          if (msg.success === false) p.reject(new Error(`pi ${msg.command}: ${msg.error ?? 'failed'}`));
          else p.resolve(msg.data);
        } else onEvent?.(msg);
      },
      (line) => log('pi: ' + line),
    );
  }

  function send(command: Record<string, unknown>): Promise<any> {
    if (!proc) return Promise.reject(new Error('pi is not running'));
    const id = `req-${++seq}`;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      proc!.stdin!.write(JSON.stringify({ ...command, id }) + '\n');
    });
  }

  const current = async (): Promise<string> => (await send({ type: 'get_state' })).sessionFile;

  async function open(sessionId: string) {
    if (!proc) start(directory ?? workspace);
    if (active === sessionId) return;
    await send({ type: 'switch_session', sessionPath: sessionId });
    active = sessionId;
  }

  const backend: AgentBackend = {
    name: 'pi',
    model,
    files: { instructions: 'AGENTS.md', skills: SKILLS },

    async createSession({ directory: dir }) {
      if (!proc || directory !== dir) {
        proc?.kill();
        start(dir); // starts on a new session
      } else await send({ type: 'new_session' });
      active = await current();
      return { id: active };
    },

    async *prompt(sessionId, text) {
      await open(sessionId);
      const events = channel<any>();
      onEvent = events.push;
      try {
        await send({ type: 'prompt', message: text });
        for await (const ev of events) {
          if (ev.type === 'agent_end') {
            // Marker: how many user messages the session has, i.e. where the next turn would start.
            const forkable = await send({ type: 'get_fork_messages' }).catch(() => ({ messages: [] }));
            yield { type: 'turn-end', ...piOutcome(ev.messages), lastMessageId: `user:${forkable.messages.length}` };
            return;
          }
          for (const out of mapPiEvent(ev)) yield out;
        }
      } finally {
        onEvent = null;
      }
    },

    async interrupt() {
      await send({ type: 'abort' });
    },

    async fork(sessionId, { upTo }) {
      const keep = Number(upTo.match(/^user:(\d+)$/)?.[1] ?? NaN);
      if (!Number.isInteger(keep)) throw new Error(`not a pi marker: ${upTo}`);
      await open(sessionId);
      const { messages } = await send({ type: 'get_fork_messages' });
      const next = messages[keep]; // the first user message to leave out
      if (!next) return { id: sessionId };
      const r = await send({ type: 'fork', entryId: next.entryId });
      if (r?.cancelled) throw new Error('pi cancelled the fork');
      active = await current();
      return { id: active };
    },

    async close() {
      proc?.kill();
    },
  };
  return backend;
}
