// Agent backend #1: OpenCode (v2 server API, verified against opencode 2.1.4). Implements
// AgentBackend (./backend.ts).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentBackend, AgentEvent, AgentMessage, AgentModel } from './backend.ts';

interface ServerEvent {
  type: string;
  data?: Record<string, any>;
}

export interface OpenCodeOptions {
  bin?: string;
  port?: number;
  model?: AgentModel;
  env?: Record<string, string>;
  log?: (msg: string) => void;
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
  // for their own coding), only the workspace's .opencode/skills (the native modules, agent/skills.ts).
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
      case 'session.tool.called':
        return { type: 'tool', status: 'called', name, input: d.input };
      case 'session.tool.success':
        return { type: 'tool', status: 'success', name };
      case 'session.tool.error':
      case 'session.tool.failed':
        return { type: 'tool', status: 'error', name, error: d.error };
      case 'session.usage.updated':
        return { type: 'usage', tokens: d.tokens, cost: d.cost };
      default:
        return null;
    }
  }

  const backend: AgentBackend = {
    name: 'opencode',
    model,
    skillsDir: '.opencode/skills',

    async createSession({ directory, model: m = model }) {
      const res = await api('POST', '/api/session', {
        location: { directory },
        model: m,
        // The agent works in its own workspace container; everything inside it is allowed.
        permissions: [{ action: '*', resource: '*', effect: 'allow' }],
      });
      return { id: res.data.id };
    },

    async *prompt(sessionId, text) {
      const queue: ServerEvent[] = [];
      let wake: (() => void) | null = null;
      let ended = false;
      turns.set(sessionId, (ev) => {
        queue.push(ev);
        if (wake) {
          wake();
          wake = null;
        }
      });
      try {
        const sent = await api('POST', `/api/session/${sessionId}/prompt`, { text });
        const userMessageId: string = sent.data.id;
        while (!ended) {
          if (!queue.length) await new Promise<void>((r) => (wake = r));
          while (queue.length) {
            const ev = queue.shift()!;
            if (ev.type === 'form.created' && ev.data?.form?.id) {
              // The question tool (or any other form): the turn waits until answer() or dismiss().
              const f = ev.data.form;
              yield { type: 'question', question: { id: f.id, title: f.title ?? '', fields: (f.fields ?? []).filter((x: { hidden?: boolean }) => !x.hidden) } };
              continue;
            }
            if (ev.type.startsWith('session.execution.') && ev.type !== 'session.execution.started') {
              ended = true;
              const msgs = await backend.messages(sessionId);
              yield {
                type: 'turn-end',
                outcome: ev.type.split('.').pop()!,
                error: ev.data?.error?.message,
                userMessageId,
                lastMessageId: msgs.at(-1)?.id,
              };
              break;
            }
            const mapped = mapEvent(ev);
            if (mapped) yield mapped;
          }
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

    async fork(sessionId, { before } = {}) {
      const res = await api('POST', `/api/session/${sessionId}/fork`, before ? { before } : {});
      return { id: res.data.id };
    },

    async messages(sessionId): Promise<AgentMessage[]> {
      const res = await api('GET', `/api/session/${sessionId}/message?limit=200`);
      return (res.data as any[])
        .slice()
        .reverse()
        .map((m) => ({
          id: m.id,
          type: m.type,
          text:
            m.text ??
            (Array.isArray(m.content)
              ? m.content
                  .filter((c: { type: string }) => c.type === 'text')
                  .map((c: { text: string }) => c.text)
                  .join('')
              : undefined),
        }));
    },

    async close() {
      sse.abort();
      proc.kill('SIGTERM');
      await new Promise<void>((r) => {
        if (proc.exitCode !== null) r();
        else proc.once('exit', () => r());
      });
    },
  };
  return backend;
}
