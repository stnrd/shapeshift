#!/usr/bin/env node
// A stand-in for `vibe-acp`: an Agent Client Protocol server on stdin/stdout, with the parts the
// adapter uses, behaving as Vibe 3.2.7 does. Logs every message it gets to $FAKE_VIBE_LOG. Sessions
// are kept in $FAKE_VIBE_STATE, so another process can resume them. By how a prompt ends:
//   "fail"  the turn fails           "hang"  it runs until it is cancelled
//   "ask"   it asks a question       "exit"  the process dies
//   "stuck" as "hang", but cancelling it is an error
//   "broke" the provider answered 402 (as 3.2.7 did against a server that does)
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { FAKE_VIBE_LOG, FAKE_VIBE_STATE } = process.env;
const sessions = FAKE_VIBE_STATE && existsSync(FAKE_VIBE_STATE) ? JSON.parse(readFileSync(FAKE_VIBE_STATE, 'utf8')) : {};
const save = () => FAKE_VIBE_STATE && writeFileSync(FAKE_VIBE_STATE, JSON.stringify(sessions));
const open = new Set();
const hanging = new Map();
const asked = new Map();
let n = 0;
const id = (kind) => `${kind}-${process.pid}-${++n}`;

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const text = (sessionId, sessionUpdate, messageId, t) => update(sessionId, { sessionUpdate, messageId, content: { type: 'text', text: t } });
const opened = () => ({ modes: { currentModeId: 'accept-edits' }, _meta: { workspace_trust: { status: 'untrusted' } } });
const refuse = (message, error = { code: -32602 }) => {
  throw Object.assign(new Error(message), { error });
};

const methods = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: {} }),
  'session/new'() {
    const sessionId = id('sess');
    sessions[sessionId] = [];
    open.add(sessionId);
    save();
    return { sessionId, ...opened() };
  },
  'session/resume'({ sessionId }) {
    if (!sessions[sessionId]) refuse(`Session not found: ${sessionId}`);
    open.add(sessionId);
    return opened();
  },
  'session/load'({ sessionId }) {
    for (const m of sessions[sessionId]) {
      text(sessionId, 'user_message_chunk', m.id, m.text);
      text(sessionId, 'agent_message_chunk', id('assistant'), 'an earlier reply');
    }
    return opened();
  },
  'session/fork'({ sessionId, _meta }) {
    const at = sessions[sessionId].findIndex((m) => m.id === _meta?.messageId);
    if (_meta?.messageId && at < 0) refuse(`Cannot find user entry: ${_meta.messageId}`);
    const fork = id('fork');
    sessions[fork] = at < 0 ? sessions[sessionId] : sessions[sessionId].slice(0, at + 1); // that turn included
    open.add(fork);
    save();
    return { sessionId: fork, modes: { currentModeId: 'auto-approve' } };
  },
  '_trust/decision': () => ({ trust_status: 'trusted' }),
  'session/set_mode': () => ({}),
  'session/set_config_option': ({ value }) => (value === 'no-such-model' ? refuse('Unknown model: no-such-model') : { configOptions: [] }),
  async 'session/prompt'({ sessionId, prompt }) {
    if (!open.has(sessionId)) refuse(`Session not found: ${sessionId}`);
    const input = prompt[0].text;
    sessions[sessionId].push({ id: id('user'), text: input });
    save();
    if (input.endsWith('exit')) process.exit(7);
    if (input.endsWith('fail')) refuse('model down');
    if (input.endsWith('broke')) refuse("You're out of Vibe allowance.", { code: -31001, data: { provider: 'mistral', model: 'm', reason: 'usage_limit' } });
    if (input.endsWith('hang')) return new Promise((r) => hanging.set(sessionId, () => r({ stopReason: 'cancelled' })));
    if (input.endsWith('stuck')) return new Promise((_, no) => hanging.set(sessionId, () => no(new Error('cancelled badly'))));
    if (input.endsWith('ask')) {
      const reqId = id('req');
      const requestedSchema = {
        properties: {
          q0: { type: 'string', title: 'Color', description: 'Red or blue?', oneOf: [{ const: 'red', title: 'red' }, { const: 'blue', title: 'blue (Recommended)' }] },
          q1: { type: 'array', description: 'Which days?', items: { anyOf: [{ const: 'mon', title: 'mon' }] } },
        },
        required: ['q0', 'q1'],
      };
      const answer = new Promise((r) => asked.set(reqId, r));
      send({ id: reqId, method: 'elicitation/create', params: { sessionId, mode: 'form', message: 'User input required', requestedSchema } });
      text(sessionId, 'agent_message_chunk', id('assistant'), JSON.stringify(await answer));
      return { stopReason: 'end_turn' };
    }
    const toolCallId = id('effect');
    const file = { toolCallId, kind: 'edit', locations: [{ path: '/app/plugins/home/index.tsx' }], _meta: { tool_name: 'edit_file', effect_kind: 'file_edit' } };
    text(sessionId, 'agent_thought_chunk', id('reasoning'), 'thinking');
    update(sessionId, { sessionUpdate: 'tool_call', status: 'in_progress', ...file });
    update(sessionId, { sessionUpdate: 'tool_call_update', status: 'completed', ...file });
    const first = id('assistant');
    text(sessionId, 'agent_message_chunk', first, 'Added ');
    text(sessionId, 'agent_message_chunk', first, 'a list');
    text(sessionId, 'agent_message_chunk', id('assistant'), '- with one item');
    return { stopReason: 'end_turn', usage: { inputTokens: 3, outputTokens: 5, totalTokens: 8 } };
  },
};

createInterface({ input: process.stdin })
  .on('line', async (line) => {
    if (FAKE_VIBE_LOG) appendFileSync(FAKE_VIBE_LOG, line + '\n');
    const m = JSON.parse(line);
    if (m.method === 'session/cancel') return hanging.get(m.params.sessionId)?.();
    if (!m.method) return asked.get(m.id)?.(m.result);
    try {
      send({ id: m.id, result: await methods[m.method](m.params) });
    } catch (e) {
      send({ id: m.id, error: { ...e.error, message: e.message } });
    }
  })
  .on('close', () => process.exit(0));
