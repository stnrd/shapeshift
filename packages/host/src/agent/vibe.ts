// Agent backend: Mistral Vibe (mistral-vibe), through `vibe-acp`, which is installed with `vibe`.
// One process serves all sessions over the Agent Client Protocol (ACP); it starts with the
// first prompt, and again when it has exited. Implements AgentBackend (./backend.ts).
//
// - Vibe reads AGENTS.md and the skills in .vibe/skills, but only in a trusted folder. ACP can't
//   trust one for a single session, so the project is added to ~/.vibe/trusted_folders.toml.
// - It writes files itself, and never asks for approval (the auto-approve mode).
// - Questions: Vibe's ask_user_question tool, as ACP elicitations.
// - Rollback: Vibe forks a session after the turn of one of the user's messages. When it can't,
//   the fork is a new session that starts with the conversation so far (./replay.ts).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question, QuestionValue } from '@shapeshift/protocol';
import type { AgentBackend, AgentEvent, BackendOptions, TurnEnd } from './backend.ts';
import { replayStore, type ReplaySession } from './replay.ts';
import { channel, jsonLines } from './stream.ts';

const MODE = 'auto-approve';

/** One ACP session update as backend events. */
export function mapVibeUpdate(u: any): AgentEvent[] {
  switch (u?.sessionUpdate) {
    case 'agent_message_chunk':
      return u.content?.text ? [{ type: 'text', delta: u.content.text }] : [];
    case 'agent_thought_chunk':
      return u.content?.text ? [{ type: 'reasoning', delta: u.content.text }] : [];
    case 'tool_call':
    case 'tool_call_update': {
      if (u._meta?.effect_kind === 'user_question') return []; // shown as the question itself
      const name = u._meta?.tool_name ?? u.kind ?? 'tool';
      // Other kinds have locations too: search results, web pages.
      const path = u.kind === 'edit' || u.kind === 'read' ? u.locations?.[0]?.path : undefined;
      const at = typeof path === 'string' ? { path } : {};
      const events: AgentEvent[] = [];
      if (u.sessionUpdate === 'tool_call') events.push({ type: 'tool', status: 'called', name, edits: u.kind === 'edit', ...at });
      if (u.status === 'completed') events.push({ type: 'tool', status: 'success', name, ...at });
      if (u.status === 'failed') events.push({ type: 'tool', status: 'error', name, ...at });
      return events;
    }
    default:
      return [];
  }
}

/** How a turn ended, from ACP's stop reason. */
export function vibeOutcome(stopReason: string): Pick<TurnEnd, 'outcome' | 'error'> {
  if (stopReason === 'end_turn') return { outcome: 'succeeded' };
  if (stopReason === 'cancelled') return { outcome: 'interrupted' };
  return { outcome: 'failed', error: `Vibe stopped early (${stopReason})` };
}

/** An ACP form elicitation as a question. Vibe accepts an answer that isn't one of the options. */
export function elicitationToQuestion(id: string, schema: any): Question {
  const fields = Object.entries<any>(schema?.properties ?? {}).map(([key, p]) => ({
    key,
    type: p.type === 'array' ? 'multiselect' : 'string',
    ...(p.title && { title: p.title }),
    description: p.description,
    options: (p.oneOf ?? p.items?.anyOf ?? []).map((o: any) => ({ value: o.const, label: o.title ?? o.const })),
    custom: true,
    required: true,
  }));
  return { id, title: fields.length === 1 ? (fields[0]!.title ?? '') : 'Questions', fields };
}

/** An answer as Vibe takes it: every field filled in, as a list for a multiselect. */
export function elicitationContent(q: Question, answer: Record<string, QuestionValue>, missing = 'No answer') {
  return Object.fromEntries(
    q.fields.map(({ key, type }) => {
      const given = [answer[key] ?? []].flat().map(String).filter(Boolean);
      const values = given.length ? given : [missing];
      return [key, type === 'multiselect' ? values : values.join(', ')];
    }),
  );
}

/** How long a closed Vibe gets to save its sessions before it is killed. */
const CLOSE_MS = 3000;

/**
 * Starts `vibe-acp` and speaks the Agent Client Protocol with it (https://agentclientprotocol.com):
 * JSON-RPC 2.0 over stdin and stdout, one message per line.
 */
function connectAcp(
  { bin, cwd, env, log }: { bin: string; cwd: string; env: Record<string, string> | undefined; log(msg: string): void },
  on: {
    update(sessionId: string, update: any): void;
    /** A permission or a question; what it resolves to is the response. */
    request(method: string, params: any): Promise<unknown>;
    /** The process ended, or never started. Calls still waiting have been rejected. */
    exit(): void;
  },
) {
  const child = spawn(bin, [], { cwd, env: { ...process.env, ...env } });
  const calls = new Map<number, { resolve(result: any): void; reject(e: Error): void }>();
  let lastId = 0;
  let gone: Error | undefined;
  let exited!: () => void;
  const exit = new Promise<void>((r) => (exited = r));

  const send = (message: object) => {
    if (!gone) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };
  const end = (why: Error) => {
    if (gone) return;
    gone = why;
    for (const c of calls.values()) c.reject(why);
    calls.clear();
    exited();
    on.exit();
  };
  child.on('error', (e) => end(new Error(`${bin} could not be started: ${e.message}`)));
  // 'close', not 'exit': stdout is drained by then, so the last responses have arrived.
  child.on('close', (code, signal) => end(new Error(`${bin} exited (${code ?? signal})`)));
  child.stdin.on('error', () => {}); // written to while it exits; 'close' reports it
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d: string) => log(d.trimEnd()));

  jsonLines(
    child.stdout,
    (m) => {
      if (m.method && m.id !== undefined) {
        on.request(m.method, m.params).then(
          (result) => send({ id: m.id, result }),
          (e) => send({ id: m.id, error: { code: -32601, message: String(e?.message ?? e) } }),
        );
      } else if (m.method) {
        if (m.method === 'session/update') on.update(m.params.sessionId, m.params.update);
      } else {
        const c = calls.get(m.id);
        calls.delete(m.id);
        if (m.error) c?.reject(Object.assign(new Error(m.error.message), { data: m.error.data }));
        else c?.resolve(m.result);
      }
    },
    log,
  );

  return {
    call: (method: string, params: object) =>
      new Promise<any>((resolve, reject) => {
        if (gone) return reject(gone);
        const id = ++lastId;
        calls.set(id, { resolve, reject });
        send({ id, method, params });
      }),
    notify: (method: string, params: object) => send({ method, params }),
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill('SIGKILL'), CLOSE_MS);
      await exit;
      clearTimeout(timer);
    },
  };
}

type AcpConnection = ReturnType<typeof connectAcp>;

interface Turn {
  events: ReturnType<typeof channel<AgentEvent>>;
  /** Vibe's session id, once the prompt has been sent. */
  native?: string;
  interrupted: boolean;
  questions: Map<string, { question: Question; respond(response: object): void }>;
}

export async function createVibeBackend({ bin = 'vibe', model, env, project, stateDir, log = () => {} }: BackendOptions): Promise<AgentBackend> {
  const store = replayStore(join(stateDir, 'sessions'));
  const acpBin = bin.replace(/vibe$/, 'vibe-acp'); // the two are installed side by side
  const turns = new Map<string, Turn>(); // by our session id
  let connection: Promise<AcpConnection> | undefined;
  /** Vibe sessions the running process has open and set up. */
  const open = new Set<string>();
  /** While a session's history is read: its user messages' ids, oldest first. */
  let history: { native: string; ids: Set<string> } | undefined;

  const turnOf = (native: string) => [...turns.values()].find((t) => t.native === native);

  function connect() {
    if (connection) return connection;
    const acp = connectAcp({ bin: acpBin, cwd: project, env, log: (m) => log('vibe: ' + m) }, {
      update(native, update) {
        if (history?.native === native) {
          if (update.sessionUpdate === 'user_message_chunk') history.ids.add(update.messageId);
          return;
        }
        const turn = turnOf(native);
        if (turn) for (const ev of textBreaks(turn, update)) turn.events.push(ev);
      },
      async request(method, params) {
        const turn = turnOf(params?.sessionId);
        if (method === 'session/request_permission') {
          // Only when the auto-approve mode isn't available (an organisation can turn it off).
          const allow = params.options.find((o: any) => o.kind === 'allow_once');
          return { outcome: allow && turn && !turn.interrupted ? { outcome: 'selected', optionId: allow.optionId } : { outcome: 'cancelled' } };
        }
        if (method === 'elicitation/create') {
          if (!turn || turn.interrupted) return { action: 'cancel' };
          const question = elicitationToQuestion(randomUUID(), params.requestedSchema);
          return new Promise((respond) => {
            turn.questions.set(question.id, { question, respond });
            turn.events.push({ type: 'question', question });
          });
        }
        throw new Error(`${method} is not supported`);
      },
      exit() {
        connection = undefined;
        open.clear();
      },
    });
    connection = acp.call('initialize', { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } }).then(() => acp);
    return connection;
  }

  /** A second message in one turn starts on a new paragraph. */
  const lastMessage = new WeakMap<Turn, string>();
  function textBreaks(turn: Turn, update: any): AgentEvent[] {
    const events = mapVibeUpdate(update);
    if (events[0]?.type === 'text') {
      const last = lastMessage.get(turn);
      if (last !== undefined && last !== update.messageId) events[0].delta = '\n\n' + events[0].delta;
      lastMessage.set(turn, update.messageId);
    }
    return events;
  }

  /** Trust, mode and model, for a session this process has just opened. */
  async function setUp(acp: AcpConnection, native: string, directory: string, opened: any) {
    if (opened?._meta?.workspace_trust?.status === 'untrusted') {
      await acp
        .call('_trust/decision', { sessionId: native, cwd: directory, decision: 'trust_cwd' })
        .catch((e) => log(`vibe: the project isn't trusted, so AGENTS.md and the skills aren't read: ${e.message}`));
    }
    if (opened?.modes?.currentModeId !== MODE) {
      await acp.call('session/set_mode', { sessionId: native, modeId: MODE }).catch((e) => log(`vibe: no ${MODE} mode: ${e.message}`));
    }
    if (model) await acp.call('session/set_config_option', { sessionId: native, configId: 'model', value: model.id });
    open.add(native);
  }

  /** The session's Vibe session, open in the running process. */
  async function openSession(acp: AcpConnection, s: ReplaySession): Promise<string> {
    if (s.native && open.has(s.native)) return s.native;
    const at = { cwd: s.directory, mcpServers: [] };
    const opened = s.native ? await acp.call('session/resume', { sessionId: s.native, ...at }) : await acp.call('session/new', at);
    const native: string = s.native ?? opened.sessionId;
    await setUp(acp, native, s.directory, opened);
    return native;
  }

  /** Vibe's own fork of `s` after its first `keep` turns; undefined when the two can't be matched. */
  async function forkNative(s: ReplaySession, keep: number): Promise<string | undefined> {
    // Turns replayed into this session are one message there, so only the ones after it count.
    const count = keep - s.inherited;
    if (!s.native || count <= 0) return undefined;
    const acp = await connect();
    await openSession(acp, s);
    const at = { cwd: s.directory, mcpServers: [] };
    const seen = { native: s.native, ids: new Set<string>() };
    history = seen;
    try {
      await acp.call('session/load', { sessionId: s.native, ...at });
    } finally {
      history = undefined;
    }
    const ids = [...seen.ids];
    if (ids.length !== s.turns.length - s.inherited) return undefined;
    // The last message to keep; its turn is kept whole. In _meta: Vibe's ACP library drops
    // parameters the protocol doesn't have.
    const forked = await acp.call('session/fork', { sessionId: s.native, ...at, _meta: { messageId: ids[count - 1] } });
    await setUp(acp, forked.sessionId, s.directory, forked);
    return forked.sessionId;
  }

  return {
    name: 'vibe',
    model,
    files: { instructions: 'AGENTS.md', skills: '.vibe/skills' },
    images: true,

    async createSession({ directory }) {
      return { id: store.create(directory).id };
    },

    async *prompt(sessionId, text, images = []) {
      const s = store.get(sessionId);
      const turn: Turn = { events: channel<AgentEvent>(), interrupted: false, questions: new Map() };
      turns.set(sessionId, turn);
      let end: Pick<TurnEnd, 'outcome' | 'error' | 'errorCode'> = { outcome: 'interrupted' };

      const run = async () => {
        const acp = await connect();
        const native = await openSession(acp, s);
        if (turn.interrupted) return;
        const input = store.input(s, text); // before `native` is saved: it looks at that
        if (s.native !== native) store.save(Object.assign(s, { native }));
        turn.native = native;
        const res = await acp.call('session/prompt', {
          sessionId: native,
          prompt: [
            { type: 'text', text: input },
            ...images.map((i) => ({ type: 'image', mimeType: i.mime, data: readFileSync(i.path).toString('base64') })),
          ],
        });
        if (res.usage) turn.events.push({ type: 'usage', tokens: res.usage, cost: undefined });
        end = vibeOutcome(res.stopReason);
      };
      const done = run()
        .catch((e: Error & { data?: { reason?: unknown } }) => {
          // Vibe's word for a provider that answered 402 (payment required).
          const errorCode = e.data?.reason === 'usage_limit' ? ('balance' as const) : undefined;
          if (!turn.interrupted) end = { outcome: 'failed', error: e.message, ...(errorCode && { errorCode }) };
          log('vibe: ' + e.message);
        })
        .finally(() => turn.events.end());

      let reply = '';
      try {
        for await (const ev of turn.events) {
          if (ev.type === 'text') reply += ev.delta;
          yield ev;
        }
        await done;
        if (turn.native) {
          s.turns.push({ user: text, reply });
          store.save(s);
        }
        yield { type: 'turn-end', ...end, lastMessageId: store.marker(s) };
      } finally {
        for (const q of turn.questions.values()) q.respond({ action: 'cancel' });
        if (turns.get(sessionId) === turn) turns.delete(sessionId);
      }
    },

    async interrupt(sessionId) {
      const turn = turns.get(sessionId);
      if (!turn) return;
      turn.interrupted = true;
      if (turn.native) (await connection)?.notify('session/cancel', { sessionId: turn.native });
    },

    async answer(sessionId, questionId, answer) {
      const open = turns.get(sessionId)?.questions.get(questionId);
      if (!open) throw new Error('the question is no longer open');
      turns.get(sessionId)!.questions.delete(questionId);
      open.respond({ action: 'accept', content: elicitationContent(open.question, answer) });
    },

    async dismiss(sessionId, questionId, message) {
      const open = turns.get(sessionId)?.questions.get(questionId);
      if (!open) return;
      turns.get(sessionId)!.questions.delete(questionId);
      // A declined form can't say why, so the message goes along as the answer.
      open.respond(message ? { action: 'accept', content: elicitationContent(open.question, {}, message) } : { action: 'decline' });
    },

    async fork(sessionId, { upTo }) {
      const from = store.get(sessionId);
      const fork = store.fork(sessionId, upTo);
      if (fork.id === from.id) return { id: from.id };
      try {
        const native = await forkNative(from, fork.turns.length);
        if (native) store.save(Object.assign(fork, { native, inherited: from.inherited }));
      } catch (e) {
        log(`vibe: replaying the conversation instead of forking it: ${(e as Error).message}`);
      }
      return { id: fork.id };
    },

    async close() {
      await (await connection?.catch(() => undefined))?.close();
    },
  };
}
