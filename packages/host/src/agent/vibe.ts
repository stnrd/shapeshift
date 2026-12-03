// Agent backend: Mistral Vibe (mistral-vibe), driven through its programmatic CLI mode: one
// `vibe -p` process per prompt, the prompt on stdin, one JSON history entry per completed item on
// stdout (`--output streaming`). Its export.json (--output-dir) names the session, so the next
// prompt resumes it (`--resume <id>`). Implements AgentBackend (./backend.ts).
//
// - Vibe reads AGENTS.md and the skills in .vibe/skills from the project.
// - It writes files itself, and never asks for approval (--auto-approve).
// - Questions: Vibe disables its question prompt in programmatic mode; AGENTS.md tells it to ask
//   in its reply.
// - Rollback: Vibe can't fork a conversation programmatically, so a fork is a new session that
//   starts with the conversation so far (./replay.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isEditTool, type AgentBackend, type AgentEvent, type BackendOptions } from './backend.ts';
import { replayStore } from './replay.ts';
import { channel, jsonLines } from './stream.ts';

const SKILLS = '.vibe/skills';

// Whether interrupt() stopped the run in flight, per session (read and cleared at the next turn).
const interruptedRef = new Map<string, boolean>();

/** One streamed history entry (PublicHistoryEntry), as backend events. Entries arrive only when
 * completed, so text comes as whole messages: a second one starts on a new paragraph. */
export function mapVibeEntry(entry: any): AgentEvent[] {
  switch (entry?.type) {
    case 'message': {
      if (entry.role !== 'assistant') return [];
      const delta = (entry.content ?? [])
        .filter((c: any) => c?.type === 'text')
        .map((c: any) => c.text)
        .join('');
      return delta ? [{ type: 'text', delta }] : [];
    }
    case 'reasoning':
      return entry.text ? [{ type: 'reasoning', delta: entry.text }] : [];
    case 'effect': {
      // `detail` is the call, `state` the settled result; both only in the same completed entry.
      const name = entry.detail?.toolName ?? entry.detail?.kind ?? 'tool';
      const input = entry.detail?.input ?? {};
      const path = input.path ?? input.file_path ?? input.notebook_path;
      const edits = isEditTool(name);
      const status = entry.state?.status === 'failed' ? 'error' : 'success';
      return [
        { type: 'tool', status: 'called', name, edits, ...(typeof path === 'string' && { path }) },
        { type: 'tool', status, name, ...(typeof path === 'string' && { path }) },
      ];
    }
    default:
      return [];
  }
}

/** How `vibe -p` ended, from its exit code and export.json. Exit 3 is a stop: a limit, SIGTERM
 * (our interrupt) or the model declining; the export says which, as `stop_reason`. */
export function vibeOutcome(code: number | null, run: any, interrupted: boolean): { outcome: 'succeeded' | 'failed' | 'interrupted'; error?: string } {
  if (interrupted || code === 3) return { outcome: 'interrupted' };
  if (code === 0) return { outcome: 'succeeded' };
  const error = run?.error?.message ?? `vibe exited (${code})`;
  return { outcome: 'failed', error };
}

export async function createVibeBackend({ bin = 'vibe', model, env, project, stateDir, log = () => {} }: BackendOptions): Promise<AgentBackend> {
  const store = replayStore(join(stateDir, 'sessions'));
  const running = new Map<string, ChildProcess>();

  const backend: AgentBackend = {
    name: 'vibe',
    model,
    files: { instructions: 'AGENTS.md', skills: SKILLS },

    async createSession({ directory }) {
      return { id: store.create(directory).id };
    },

    async *prompt(sessionId, text) {
      const s = store.get(sessionId);
      interruptedRef.delete(sessionId);
      const runDir = join(stateDir, 'run');
      rmSync(runDir, { recursive: true, force: true });
      mkdirSync(runDir, { recursive: true });
      const args = [
        '-p', '--output', 'streaming', '--auto-approve', '--trust',
        '--output-dir', runDir,
        ...(model ? ['--model', model.id] : []),
        ...(s.native ? ['--resume', s.native] : []),
      ];
      const child = spawn(bin, args, { cwd: s.directory, env: { ...process.env, ...env } });
      running.set(sessionId, child);
      child.stdin!.end(store.input(s, text));
      child.stderr!.setEncoding('utf8');
      child.stderr!.on('data', (d: string) => log('vibe: ' + d.trimEnd()));

      let reply = '';
      child.on('exit', () => {
        if (running.get(sessionId) === child) running.delete(sessionId);
      });

      // Each entry goes out as soon as Vibe prints it: the phone shows progress, and the chat only
      // interrupts a backend that has yielded something, so buffering until exit made stop a no-op.
      const events = channel<AgentEvent>();
      let code: number | null = null;
      // 'close', not 'exit': stdout is drained by then, so no entry arrives after end().
      child.on('close', (c) => {
        code = c;
        events.end();
      });
      jsonLines(child.stdout!, (entry) => {
        for (const out of mapVibeEntry(entry)) {
          // A second message in one turn starts on a new paragraph.
          if (out.type === 'text' && reply) out.delta = '\n\n' + out.delta;
          if (out.type === 'text') reply += out.delta;
          events.push(out);
        }
      });

      try {
        yield* events;
        const run = existsSync(join(runDir, 'export.json'))
          ? JSON.parse(readFileSync(join(runDir, 'export.json'), 'utf8'))
          : undefined;
        // The session this run worked in: resume it on the next prompt.
        if (run?.session_id && run.session_id !== s.native) {
          store.save(Object.assign(s, { native: run.session_id }));
        }
        if (run?.usage) yield { type: 'usage', tokens: run.usage, cost: run.cost_usd };
        const interrupted = interruptedRef.get(sessionId) ?? false;
        interruptedRef.delete(sessionId);
        const { outcome, error } = vibeOutcome(code, run, interrupted);
        s.turns.push({ user: text, reply });
        store.save(s);
        yield { type: 'turn-end', outcome, error, lastMessageId: store.marker(s) };
      } finally {
        running.delete(sessionId);
      }
    },

    async interrupt(sessionId) {
      const child = running.get(sessionId);
      if (!child || child.exitCode !== null) return;
      interruptedRef.set(sessionId, true);
      child.kill('SIGTERM'); // Vibe stops on SIGTERM and still writes its export
    },

    async fork(sessionId, { upTo }) {
      return { id: store.fork(sessionId, upTo).id };
    },
  };
  return backend;
}
