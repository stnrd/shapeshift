// Agent backend: OpenCode (v2 server API, verified against opencode 2.1.4). Implements
// AgentBackend (./backend.ts). One private `opencode serve` per host, driven over HTTP + SSE.
// Questions: OpenCode's question tool ("forms"). Rollback: OpenCode's own session fork.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isEditTool, type AgentBackend, type AgentEvent, type BackendOptions } from './backend.ts';
import { channel } from './stream.ts';

interface ServerEvent {
  type: string;
  data?: Record<string, any>;
}

export interface OpenCodeOptions extends Partial<BackendOptions> {
  port?: number;
}

interface Message {
  id: string;
}

export async function createOpenCodeBackend({
  bin = join(homedir(), '.opencode/bin/opencode'),
  port = 0,
  model = { providerID: 'opencode', id: 'glm-5.3-flash-free' },
  env = {},
  log = () => {},
}: OpenCodeOptions = {}): Promise<AgentBackend> {
  // Own private server per host (in production: per user container). We choose the password, the
  // server only listens on loopback, and only the Shapeshift host talks to it.
  const password = randomBytes(24).toString('base64url');
  // OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: don't load the skills in ~/.claude/skills (the person's own,
  // for their own coding), only the project's .opencode/skills (the native modules, agent/skills.ts).
  const proc = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port || 40000 + Math.floor(Math.random() * 20000))], {
    env: { ...process.env, ...env, OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1', OPENCODE_SERVER_PASSWORD: password },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = await new Promise<string>((resolve, reject) => {
    let out = '';
    const onData = (d: Buffer) => {
      out += d;
      const m = out.match(/listening on (http:\/\/\S+)/);
      if (m) resolve(m[1]!);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => reject(new Error(`opencode serve exited (${code}): ${out}`)));
    setTimeout(() => reject(new Error('opencode serve did not start: ' + out)), 30000).unref();
  });
  const headers = { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64'), 'content-type': 'application/json' };
  async function api(method: string, path: string, body?: unknown) {
    const r = await fetch(base + path, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const text = await r.text();
    const json = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error(`opencode ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return json;
  }

  // One shared SSE subscription; events are routed to the session's active turn.
  const turns = new Map<string, (ev: ServerEvent) => void>(); // sessionId -> push(event)
  const sse = new AbortController();
  void (async () => {
    const r = await fetch(base + '/api/event', { headers, signal: sse.signal });
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = raw
          .split('\n')
          .filter((l) => l.startsWith('data: '))
          .map((l) => l.slice(6))
          .join('\n');
        if (!data) continue;
        let ev: ServerEvent;
        try {
          ev = JSON.parse(data);
        } catch {
          continue;
        }
        turns.get(ev.data?.sessionID ?? ev.data?.form?.sessionID)?.(ev);
      }
    }
  })().catch((e) => {
    if (!sse.signal.aborted) log('opencode event stream ended: ' + e);
  });

  const toolNames = new Map<string, string>(); // tool call id -> name (the name arrives on input.started)
  function mapEvent(ev: ServerEvent): AgentEvent | null {
    const d = ev.data ?? {};
    const toolName: string | undefined = d.name ?? d.tool ?? d.toolName;
    if (d.id && toolName) toolNames.set(d.id, toolName);
    const name = toolName ?? toolNames.get(d.id);
    switch (ev.type) {
      case 'session.text.delta':
        return { type: 'text', delta: d.delta };
      case 'session.reasoning.delta':
        return { type: 'reasoning', delta: d.delta };
      case 'session.tool.called': {
        const path = d.input?.filePath ?? d.input?.path;
        return { type: 'tool', status: 'called', name: name ?? 'tool', edits: isEditTool(name), ...(typeof path === 'string' && { path }) };
      }
      case 'session.tool.success':
        return { type: 'tool', status: 'success', name: name ?? 'tool' };
      case 'session.tool.error':
      case 'session.tool.failed':
        return { type: 'tool', status: 'error', name: name ?? 'tool', error: d.error };
      case 'session.usage.updated':
        return { type: 'usage', tokens: d.tokens, cost: d.cost };
      default:
        return null;
    }
  }

  /** Oldest first. */
  async function messages(sessionId: string): Promise<Message[]> {
    const res = await api('GET', `/api/session/${sessionId}/message?limit=200`);
    return (res.data as Message[]).slice().reverse();
  }

  const backend: AgentBackend = {
    name: 'opencode',
    model,
    files: { instructions: 'AGENTS.md', skills: '.opencode/skills' },

    async createSession({ directory }) {
      const res = await api('POST', '/api/session', {
        location: { directory },
        model,
        // The agent works in its own project container; everything inside it is allowed.
        permissions: [{ action: '*', resource: '*', effect: 'allow' }],
      });
      return { id: res.data.id };
    },

    async *prompt(sessionId, text) {
      const events = channel<ServerEvent>();
      turns.set(sessionId, events.push);
      try {
        await api('POST', `/api/session/${sessionId}/prompt`, { text });
        for await (const ev of events) {
          if (ev.type === 'form.created' && ev.data?.form?.id) {
            // The question tool (or any other form): the turn waits until answer() or dismiss().
            const f = ev.data.form;
            yield { type: 'question', question: { id: f.id, title: f.title ?? '', fields: (f.fields ?? []).filter((x: { hidden?: boolean }) => !x.hidden) } };
            continue;
          }
          if (ev.type.startsWith('session.execution.') && ev.type !== 'session.execution.started') {
            const how = ev.type.split('.').pop();
            yield {
              type: 'turn-end',
              outcome: how === 'succeeded' ? 'succeeded' : how === 'interrupted' || how === 'cancelled' ? 'interrupted' : 'failed',
              error: ev.data?.error?.message,
              lastMessageId: (await messages(sessionId)).at(-1)?.id,
            };
            return;
          }
          const mapped = mapEvent(ev);
          if (mapped) yield mapped;
        }
      } finally {
        turns.delete(sessionId);
      }
    },

    async interrupt(sessionId) {
      await api('POST', `/api/session/${sessionId}/interrupt`);
    },

    async answer(sessionId, questionId, answer) {
      await api('POST', `/api/session/${sessionId}/form/${questionId}/reply`, { answer });
    },

    async dismiss(sessionId, questionId, message) {
      const q = message ? `?message=${encodeURIComponent(message)}` : '';
      await api('DELETE', `/api/session/${sessionId}/form/${questionId}${q}`);
    },

    async fork(sessionId, { upTo }) {
      // OpenCode forks *before* a message: the one right after `upTo`.
      const msgs = await messages(sessionId);
      const next = msgs[msgs.findIndex((m) => m.id === upTo) + 1];
      if (!msgs.some((m) => m.id === upTo) || !next) return { id: sessionId };
      const res = await api('POST', `/api/session/${sessionId}/fork`, { before: next.id });
      return { id: res.data.id };
    },

    async close() {
      sse.abort();
      proc.kill('SIGTERM');
      await new Promise<void>((r) => {
        if (proc.exitCode !== null || proc.signalCode !== null) r(); // ended already, by itself or by a signal
        else proc.once('exit', () => r());
      });
    },
  };
  return backend;
}
