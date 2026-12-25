// The agent harness adapters (src/agent/): the registry, each adapter's event mapping, and the pi,
// Codex and Vibe adapters end to end against stand-in binaries (test/fixtures/fake-*.mjs).
// Claude Code is only covered by its mapping here: it needs a logged-in Claude Code to run.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { answersOf, askToQuestion, mapClaudeMessage } from '../src/agent/claude.ts';
import { mapCodexEvent } from '../src/agent/codex.ts';
import { mapPiEvent, piOutcome } from '../src/agent/pi.ts';
import { elicitationContent, elicitationToQuestion, mapVibeUpdate, vibeOutcome } from '../src/agent/vibe.ts';
import { createBackend, isHarness, parseModel } from '../src/agent/registry.ts';
import { replayStore } from '../src/agent/replay.ts';
import { fixture, waitFor } from './helpers.ts';

const dirs: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'shapeshift-agents-'))); // macOS: /var links to /private/var
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function turn(backend: AgentBackend, sid: string, text: string) {
  const events: AgentEvent[] = [];
  for await (const ev of backend.prompt(sid, text)) events.push(ev);
  const end = events.at(-1);
  if (end?.type !== 'turn-end') throw new Error('no turn-end');
  const reply = events.map((e) => (e.type === 'text' ? e.delta : '')).join('');
  const tools = events.filter((e) => e.type === 'tool');
  return { end, reply, tools };
}

describe('registry', () => {
  it('knows the harnesses by name', () => {
    expect(['opencode', 'claude', 'codex', 'pi', 'vibe'].every(isHarness)).toBe(true);
    expect(isHarness('toString')).toBe(false);
  });

  it('reads provider/id, or an id for the harness’s own provider', () => {
    expect(parseModel('pi', 'deepseek/deepseek-chat')).toEqual({ providerID: 'deepseek', id: 'deepseek-chat' });
    expect(parseModel('opencode', 'openrouter/qwen/qwen3-coder')).toEqual({ providerID: 'openrouter', id: 'qwen/qwen3-coder' });
    expect(parseModel('claude', 'claude-sonnet-x')).toEqual({ providerID: 'anthropic', id: 'claude-sonnet-x' });
    expect(parseModel('opencode', undefined)).toEqual({ providerID: 'opencode', id: 'glm-5.3-flash-free' });
    expect(parseModel('codex', undefined)).toBeUndefined();
    expect(parseModel('vibe', 'mistral_large_2412')).toEqual({ providerID: 'mistral', id: 'mistral_large_2412' });
    expect(parseModel('vibe', undefined)).toBeUndefined();
  });
});

describe('Claude Code mapping', () => {
  it('streams text, and reports tool calls with their file', () => {
    expect(mapClaudeMessage({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } } } as any)).toEqual([
      { type: 'text', delta: 'Hi' },
    ]);
    const assistant = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'Edit', input: { file_path: '/ws/plugins/home/index.tsx' } }, { type: 'tool_use', name: 'Read', input: {} }] },
    };
    expect(mapClaudeMessage(assistant as any)).toEqual([
      { type: 'tool', status: 'called', name: 'Edit', edits: true, path: '/ws/plugins/home/index.tsx' },
      { type: 'tool', status: 'called', name: 'Read', edits: false },
    ]);
    // A subagent's text is not the reply.
    expect(mapClaudeMessage({ type: 'stream_event', parent_tool_use_id: 'tu1', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } } } as any)).toEqual([]);
  });

  it('turns AskUserQuestion into a question and the answer back into its answers', () => {
    const q = askToQuestion('q1', {
      questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] }],
    });
    expect(q).toStrictEqual({
      id: 'q1',
      title: 'Colour',
      fields: [
        {
          key: 'Which colour?',
          type: 'string',
          title: 'Colour',
          description: 'Which colour?',
          options: [{ value: 'Red', label: 'Red', description: 'warm' }, { value: 'Blue', label: 'Blue' }],
          custom: true,
        },
      ],
    });
    expect(answersOf({ 'Which colour?': 'Red', 'Which sizes?': ['S', 'M'] })).toEqual({ 'Which colour?': 'Red', 'Which sizes?': 'S, M' });
  });

  it('passes on thinking and usage, and leaves out subagents and questions', () => {
    const delta = (d: object) => mapClaudeMessage({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: d } } as any);
    expect(delta({ type: 'thinking_delta', thinking: 'hm' })).toEqual([{ type: 'reasoning', delta: 'hm' }]);
    expect(delta({ type: 'input_json_delta', partial_json: '{' })).toEqual([]);
    expect(mapClaudeMessage({ type: 'result', subtype: 'success', usage: { input_tokens: 3 }, total_cost_usd: 0.01 } as any)).toEqual([
      { type: 'usage', tokens: { input_tokens: 3 }, cost: 0.01 },
    ]);
    const tools = (parent: string | null, ...content: object[]) => mapClaudeMessage({ type: 'assistant', parent_tool_use_id: parent, message: { content } } as any);
    expect(tools('tu1', { type: 'tool_use', name: 'Edit', input: { file_path: 'x' } })).toEqual([]); // a subagent's
    expect(tools(null, { type: 'tool_use', name: 'AskUserQuestion', input: { questions: [] } })).toEqual([]); // becomes a question
    expect(tools(null, { type: 'tool_use', name: 'NotebookEdit', input: { notebook_path: 'n.ipynb' } }, { type: 'tool_use', name: 'Grep', input: { path: 'plugins' } })).toEqual([
      { type: 'tool', status: 'called', name: 'NotebookEdit', edits: true, path: 'n.ipynb' },
      { type: 'tool', status: 'called', name: 'Grep', edits: false, path: 'plugins' },
    ]);
  });
});

describe('Codex mapping', () => {
  it('turns whole messages into deltas, and patches into edits per file', () => {
    const seen = new Map<string, number>();
    const msg = (id: string, text: string, type = 'item.updated') => mapCodexEvent({ type, item: { id, type: 'agent_message', text } } as any, seen);
    expect(msg('m1', 'Hel')).toEqual([{ type: 'text', delta: 'Hel' }]);
    expect(msg('m1', 'Hello', 'item.completed')).toEqual([{ type: 'text', delta: 'lo' }]);
    expect(msg('m2', 'Again', 'item.completed')).toEqual([{ type: 'text', delta: '\n\nAgain' }]);
    const patch = mapCodexEvent({ type: 'item.completed', item: { id: 'p', type: 'file_change', status: 'failed', changes: [{ path: 'a.tsx', kind: 'add' }] } } as any, seen);
    expect(patch).toEqual([
      { type: 'tool', status: 'called', name: 'patch', edits: true, path: 'a.tsx' },
      { type: 'tool', status: 'error', name: 'patch', path: 'a.tsx' },
    ]);
    expect(msg('m1', 'Hello', 'item.completed')).toEqual([]); // nothing new
  });

  it('starts no new paragraph after an empty message, and maps reasoning, commands, MCP tools and usage', () => {
    const seen = new Map<string, number>();
    const ev = (type: string, item: object) => mapCodexEvent({ type, item } as any, seen);
    expect(ev('item.started', { id: 'm1', type: 'agent_message', text: '' })).toEqual([]);
    expect(ev('item.started', { id: 'm2', type: 'agent_message', text: 'Hi' })).toEqual([{ type: 'text', delta: 'Hi' }]);

    expect(ev('item.updated', { id: 'r', type: 'reasoning', text: 'thi' })).toEqual([]);
    expect(ev('item.completed', { id: 'r', type: 'reasoning', text: 'think' })).toEqual([{ type: 'reasoning', delta: 'think' }]);

    const cmd = (type: string, status: string) => ev(type, { id: 'c', type: 'command_execution', command: 'ls', status });
    expect(cmd('item.started', 'in_progress')).toEqual([{ type: 'tool', status: 'called', name: 'shell' }]);
    expect(cmd('item.updated', 'in_progress')).toEqual([]);
    expect(cmd('item.completed', 'failed')).toEqual([{ type: 'tool', status: 'error', name: 'shell' }]);
    expect(cmd('item.completed', 'completed')).toEqual([{ type: 'tool', status: 'success', name: 'shell' }]);

    expect(ev('item.started', { id: 't', type: 'mcp_tool_call', server: 's', tool: 'lookup' })).toEqual([{ type: 'tool', status: 'called', name: 'lookup' }]);
    expect(ev('item.completed', { id: 't', type: 'mcp_tool_call', server: 's', tool: 'lookup' })).toEqual([]);

    expect(mapCodexEvent({ type: 'turn.completed', usage: { input_tokens: 1 } } as any, seen)).toEqual([{ type: 'usage', tokens: { input_tokens: 1 }, cost: undefined }]);
  });
});

describe('pi mapping', () => {
  it('maps deltas and tools, and reads the outcome from the last assistant message', () => {
    expect(mapPiEvent({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'x' } })).toEqual([{ type: 'text', delta: 'x' }]);
    expect(mapPiEvent({ type: 'tool_execution_start', toolName: 'write', args: { path: 'p.tsx' } })).toEqual([
      { type: 'tool', status: 'called', name: 'write', edits: true, path: 'p.tsx' },
    ]);
    expect(piOutcome([{ role: 'assistant', stopReason: 'stop' }])).toEqual({ outcome: 'succeeded' });
    expect(piOutcome([{ role: 'assistant', stopReason: 'aborted' }])).toEqual({ outcome: 'interrupted' });
    expect(piOutcome([{ role: 'assistant', stopReason: 'error', errorMessage: 'boom' }])).toEqual({ outcome: 'failed', error: 'boom' });
  });

  it('maps thinking, tool results and usage, and skips messages that are not the assistant’s', () => {
    expect(mapPiEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'hm' } })).toEqual([{ type: 'reasoning', delta: 'hm' }]);
    expect(mapPiEvent({ type: 'tool_execution_start', toolName: 'write', args: { file_path: 'q.tsx' } })).toEqual([
      { type: 'tool', status: 'called', name: 'write', edits: true, path: 'q.tsx' },
    ]);
    expect(mapPiEvent({ type: 'tool_execution_end', toolName: 'bash', isError: true })).toEqual([{ type: 'tool', status: 'error', name: 'bash' }]);
    expect(mapPiEvent({ type: 'tool_execution_end', toolName: 'bash', isError: false })).toEqual([{ type: 'tool', status: 'success', name: 'bash' }]);
    const usage = { input: 1, cost: { total: 0.2 } };
    expect(mapPiEvent({ type: 'message_end', message: { role: 'assistant', usage } })).toEqual([{ type: 'usage', tokens: usage, cost: 0.2 }]);
    expect(mapPiEvent({ type: 'message_end', message: { role: 'toolResult', usage } })).toEqual([]);
    expect(piOutcome([{ role: 'assistant', stopReason: 'aborted' }, { role: 'toolResult' }])).toEqual({ outcome: 'interrupted' });
  });
});

describe('replay (rollback without native fork)', () => {
  it('forks to an earlier turn and replays the conversation into the first prompt', () => {
    const dir = tmp();
    const store = replayStore(dir);
    const s = store.create('/ws');
    s.turns.push({ user: 'make a list', reply: 'Added a list' }, { user: 'make it blue', reply: 'Blue now' });
    s.native = 'thread-1';
    store.save(s);
    const f = store.fork(s.id, 'turn:1');
    expect(f.id).not.toBe(s.id);
    expect(f.turns).toEqual([{ user: 'make a list', reply: 'Added a list' }]);
    expect(store.input(f, 'make it red')).toMatch(/<earlier-conversation>\nUser: make a list\n\nYou: Added a list\n<\/earlier-conversation>\n\nmake it red$/);
    expect(store.input(s, 'next')).toBe('next'); // a native thread remembers itself
    expect(store.fork(s.id, 'turn:2')).toBe(s); // nothing after the last turn
    expect(replayStore(dir).get(f.id).turns).toHaveLength(1); // survives a restart
    expect(() => store.fork(s.id, 'user:1')).toThrow(/not a turn marker/);

    f.turns.push({ user: 'make it red', reply: '' }); // the fork's first turn failed before Codex made a thread
    expect(store.input(f, 'again')).not.toContain('make it red'); // only the inherited turns are replayed
    f.native = 'thread-2';
    expect(store.input(f, 'next')).toBe('next'); // once the fork has a thread, it remembers itself
  });

  it('replays several turns, apart', () => {
    const store = replayStore(tmp());
    const s = store.create('/ws');
    s.turns.push({ user: 'a', reply: 'A' }, { user: 'b', reply: 'B' }, { user: 'c', reply: 'C' });
    store.save(s);
    expect(store.input(store.fork(s.id, 'turn:2'), 'd')).toContain('User: a\n\nYou: A\n\n---\n\nUser: b\n\nYou: B\n</earlier-conversation>');
  });
});

describe('pi over RPC (fake pi)', () => {
  it('runs turns, forks back to an earlier one, and keeps the person’s own skills out', async () => {
    const ws = tmp();
    const log = join(ws, 'pi.log');
    mkdirSync(join(ws, '.pi', 'skills', 'react-native-webview'), { recursive: true });
    const backend = await createBackend('pi', { bin: fixture('fake-pi.mjs'), project: ws, env: { FAKE_PI_LOG: log }, model: 'deepseek/deepseek-chat' });
    try {
      const { id } = await backend.createSession({ directory: ws });
      const t1 = await turn(backend, id, 'one');
      expect(t1.reply).toBe('You said: one');
      expect(t1.tools).toContainEqual({ type: 'tool', status: 'called', name: 'edit', edits: true, path: 'plugins/home/index.tsx' });
      expect(t1.end).toMatchObject({ outcome: 'succeeded', lastMessageId: 'user:1' });
      await turn(backend, id, 'two');

      const fork = await backend.fork(id, { upTo: t1.end.lastMessageId! });
      expect(fork.id).not.toBe(id);
      expect((await turn(backend, fork.id, 'three')).end.lastMessageId).toBe('user:2'); // "one", "three"
      expect((await backend.fork(fork.id, { upTo: 'user:2' })).id).toBe(fork.id); // nothing to drop
      expect((await turn(backend, id, 'back on the old one')).end.lastMessageId).toBe('user:3');
      expect((await turn(backend, id, 'fail')).end).toMatchObject({ outcome: 'failed', error: 'model down' });

      const { argv, cwd } = JSON.parse(readFileSync(log, 'utf8').split('\n')[0]!);
      expect(cwd).toBe(ws);
      expect(argv).toEqual(expect.arrayContaining(['--mode', 'rpc', '--no-skills', '--provider', 'deepseek', '--model', 'deepseek-chat']));
      expect(argv.join(' ')).toContain(`--skill ${join(ws, '.pi', 'skills', 'react-native-webview')}`); // only the project's
      expect(argv.join(' ')).toContain(`--session-dir ${join(ws, '.shapeshift', 'agents', 'pi', 'sessions')}`);

      const other = tmp();
      await backend.createSession({ directory: other }); // pi restarts there
      expect(JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1)!).cwd).toBe(other);
    } finally {
      await backend.close?.();
    }
  });
});

describe('Codex (fake codex)', () => {
  it('streams a turn, resumes the thread, and replays the conversation into a fork', async () => {
    const ws = tmp();
    const log = join(ws, 'codex.log');
    const backend = await createBackend('codex', { bin: fixture('fake-codex.mjs'), project: ws, env: { FAKE_CODEX_LOG: log }, model: 'gpt-x' });
    const { id } = await backend.createSession({ directory: ws });
    const t1 = await turn(backend, id, 'make a list');
    expect(t1.reply).toBe('Added a list\n\n- with one item');
    expect(t1.tools[0]).toEqual({ type: 'tool', status: 'called', name: 'patch', edits: true, path: 'plugins/home/index.tsx' });
    expect(t1.end).toMatchObject({ outcome: 'succeeded', lastMessageId: 'turn:1' });
    await turn(backend, id, 'make it blue');
    const fork = await backend.fork(id, { upTo: 'turn:1' });
    await turn(backend, fork.id, 'make it red');

    const runs = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(runs[0].args).toEqual(expect.arrayContaining(['exec', '--experimental-json', '--model', 'gpt-x', '--sandbox', 'workspace-write', '--cd', ws]));
    expect(runs[0].args).not.toContain('resume');
    expect(runs[1].args).toContain('resume'); // same thread
    expect(runs[2].args).not.toContain('resume'); // the fork is a new thread...
    expect(runs[2].input).toContain('User: make a list\n\nYou: Added a list\n\n- with one item'); // ...that is told the conversation so far
    expect(runs[2].input).not.toContain('make it blue');
    expect(runs[2].input.endsWith('make it red')).toBe(true);

    expect((await turn(backend, id, 'now fail')).end).toMatchObject({ outcome: 'failed', error: 'model down' });

    const hung = turn(backend, id, 'hang');
    expect(await waitFor(() => readFileSync(log, 'utf8').includes('hang'))).toBe(true);
    await backend.interrupt(id);
    expect((await hung).end).toMatchObject({ outcome: 'interrupted' });
  });
});

describe('Vibe mapping', () => {
  const chunk = (sessionUpdate: string, text: string) => ({ sessionUpdate, messageId: 'm', content: { type: 'text', text } });

  it('maps text, reasoning and tool calls with their file', () => {
    expect(mapVibeUpdate(chunk('agent_message_chunk', 'Hi'))).toEqual([{ type: 'text', delta: 'Hi' }]);
    expect(mapVibeUpdate(chunk('user_message_chunk', 'Hi'))).toEqual([]);
    expect(mapVibeUpdate(chunk('agent_thought_chunk', 'hm'))).toEqual([{ type: 'reasoning', delta: 'hm' }]);
    const edit = { kind: 'edit', locations: [{ path: '/p.tsx' }], _meta: { tool_name: 'edit_file' } };
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call', status: 'in_progress', ...edit })).toEqual([{ type: 'tool', status: 'called', name: 'edit_file', edits: true, path: '/p.tsx' }]);
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call_update', status: 'in_progress', ...edit })).toEqual([]);
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call_update', status: 'completed', ...edit })).toEqual([{ type: 'tool', status: 'success', name: 'edit_file', path: '/p.tsx' }]);
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call_update', status: 'failed', kind: 'execute', _meta: { tool_name: 'bash' } })).toEqual([{ type: 'tool', status: 'error', name: 'bash' }]);
    expect(mapVibeUpdate({ sessionUpdate: 'session_info_update', title: 'x' })).toEqual([]);
  });

  it('leaves out the path of what is not a file, and the question tool', () => {
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call', kind: 'fetch', locations: [{ path: 'https://x.nl' }], _meta: { tool_name: 'web_fetch' } })).toEqual([{ type: 'tool', status: 'called', name: 'web_fetch', edits: false }]);
    expect(mapVibeUpdate({ sessionUpdate: 'tool_call', kind: 'other', _meta: { effect_kind: 'user_question' } })).toEqual([]);
  });

  it('reads the outcome from the stop reason', () => {
    expect(vibeOutcome('end_turn')).toEqual({ outcome: 'succeeded' });
    expect(vibeOutcome('cancelled')).toEqual({ outcome: 'interrupted' });
    expect(vibeOutcome('max_tokens')).toEqual({ outcome: 'failed', error: 'Vibe stopped early (max_tokens)' });
  });

  it('turns a form into a question, and an answer into every field of the form', () => {
    const q = elicitationToQuestion('q', {
      properties: {
        q0: { type: 'string', title: 'Color', description: 'Red or blue?', oneOf: [{ const: 'red', title: 'red (Recommended)' }] },
        q1: { type: 'array', description: 'Days?', items: { anyOf: [{ const: 'mon', title: 'mon' }] } },
      },
    });
    expect(q).toEqual({
      id: 'q',
      title: 'Questions',
      fields: [
        { key: 'q0', type: 'string', title: 'Color', description: 'Red or blue?', options: [{ value: 'red', label: 'red (Recommended)' }], custom: true, required: true },
        { key: 'q1', type: 'multiselect', description: 'Days?', options: [{ value: 'mon', label: 'mon' }], custom: true, required: true },
      ],
    });
    expect(elicitationContent(q, { q0: 'red', q1: ['mon', 'tue'] })).toEqual({ q0: 'red', q1: ['mon', 'tue'] });
    expect(elicitationContent(q, { q1: 'mon' })).toEqual({ q0: 'No answer', q1: ['mon'] });
  });
});

describe('Vibe (fake vibe-acp)', () => {
  const backends: AgentBackend[] = [];
  afterAll(() => Promise.all(backends.map((b) => b.close?.())));

  async function start(ws = tmp(), model?: string) {
    const log = join(ws, 'vibe.log');
    const env = { FAKE_VIBE_LOG: log, FAKE_VIBE_STATE: join(ws, 'vibe-state.json') };
    const backend = await createBackend('vibe', { bin: fixture('fake-vibe.mjs'), project: ws, env, model });
    backends.push(backend);
    const sent = (method: string) =>
      readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.method === method).map((m) => m.params);
    const prompts = () => sent('session/prompt').map((p) => p.prompt[0].text as string);
    return { ws, backend, sent, prompts };
  }

  it('streams turns of one session, in a trusted project that needs no approval', async () => {
    const { ws, backend, sent } = await start(tmp(), 'mistral_large_2412');
    const { id } = await backend.createSession({ directory: ws });
    const t1 = await turn(backend, id, 'make a list');
    expect(t1.reply).toBe('Added a list\n\n- with one item');
    expect(t1.tools).toEqual([
      { type: 'tool', status: 'called', name: 'edit_file', edits: true, path: '/app/plugins/home/index.tsx' },
      { type: 'tool', status: 'success', name: 'edit_file', path: '/app/plugins/home/index.tsx' },
    ]);
    expect(t1.end).toMatchObject({ outcome: 'succeeded', lastMessageId: 'turn:1' });
    await turn(backend, id, 'make it blue');
    expect(sent('initialize')).toHaveLength(1);
    expect(sent('session/new')).toHaveLength(1);
    expect(sent('_trust/decision')).toEqual([{ sessionId: expect.any(String), cwd: ws, decision: 'trust_cwd' }]);
    expect(sent('session/set_mode')).toMatchObject([{ modeId: 'auto-approve' }]);
    expect(sent('session/set_config_option')).toMatchObject([{ configId: 'model', value: 'mistral_large_2412' }]);
  });

  it('forks where the turn ended, also from a fork and after a restart', async () => {
    const first = await start();
    const { id } = await first.backend.createSession({ directory: first.ws });
    for (const text of ['one', 'two', 'three']) await turn(first.backend, id, text);
    await first.backend.close!();

    const { ws, backend, prompts } = await start(first.ws);
    const history = (native: string) => JSON.parse(readFileSync(join(ws, 'vibe-state.json'), 'utf8'))[native].map((m: { text: string }) => m.text);
    const nativeOf = (sid: string) => JSON.parse(readFileSync(join(ws, '.shapeshift/agents/vibe/sessions', `${sid}.json`), 'utf8')).native;
    const fork = await backend.fork(id, { upTo: 'turn:2' });
    await turn(backend, fork.id, 'four');
    expect(history(nativeOf(fork.id))).toEqual(['one', 'two', 'four']);
    const again = await backend.fork(fork.id, { upTo: 'turn:1' });
    await turn(backend, again.id, 'five');
    expect(history(nativeOf(again.id))).toEqual(['one', 'five']);
    expect(prompts().at(-1)).toBe('five'); // nothing replayed
    expect(await backend.fork(id, { upTo: 'turn:3' })).toEqual({ id });
  });

  it('replays the conversation when Vibe can’t fork it', async () => {
    const { ws, backend, prompts } = await start();
    const { id } = await backend.createSession({ directory: ws });
    await turn(backend, id, 'make a list');
    await turn(backend, id, 'make it blue');
    const state = join(ws, 'vibe-state.json');
    await backend.close!();
    writeFileSync(state, '{}'); // Vibe lost the session
    const fork = await backend.fork(id, { upTo: 'turn:1' });
    await turn(backend, fork.id, 'make it red');
    expect(prompts().at(-1)).toContain('User: make a list\n\nYou: Added a list\n\n- with one item');
    expect(prompts().at(-1)).not.toContain('make it blue');
    // The replayed turn is part of one message in the new session: a later fork counts past it.
    await turn(backend, fork.id, 'make it green');
    const later = await backend.fork(fork.id, { upTo: 'turn:2' });
    await turn(backend, later.id, 'last');
    expect(prompts().at(-1)).toBe('last');
  });

  it('asks the user, and passes on an answer or what they said instead', async () => {
    const { ws, backend } = await start();
    const { id } = await backend.createSession({ directory: ws });
    const ask = async (reply: (questionId: string) => Promise<void>) => {
      let text = '';
      for await (const ev of backend.prompt(id, 'ask')) {
        if (ev.type === 'question') await reply(ev.question.id);
        if (ev.type === 'text') text += ev.delta;
      }
      return JSON.parse(text);
    };
    expect(await ask((q) => backend.answer!(id, q, { q0: 'blue', q1: ['mon'] }))).toEqual({ action: 'accept', content: { q0: 'blue', q1: ['mon'] } });
    expect(await ask((q) => backend.dismiss!(id, q, 'green please'))).toEqual({ action: 'accept', content: { q0: 'green please', q1: ['green please'] } });
    expect(await ask((q) => backend.dismiss!(id, q))).toEqual({ action: 'decline' });
    await expect(backend.answer!(id, 'gone', {})).rejects.toThrow('no longer open');
  });

  it('sends images with the prompt', async () => {
    const { ws, backend, sent } = await start();
    const { id } = await backend.createSession({ directory: ws });
    const path = join(ws, 'a.png');
    writeFileSync(path, 'png');
    for await (const _ of backend.prompt(id, 'look', [{ path, mime: 'image/png' }]));
    expect(sent('session/prompt')[0].prompt[1]).toEqual({ type: 'image', mimeType: 'image/png', data: Buffer.from('png').toString('base64') });
  });

  it('stops a turn, reports a failed one, and starts Vibe again after it exits', async () => {
    const { ws, backend, sent, prompts } = await start();
    const { id } = await backend.createSession({ directory: ws });
    // Stopped while Vibe is still starting: the prompt is never sent.
    const early = turn(backend, id, 'too soon');
    await backend.interrupt(id);
    expect((await early).end).toMatchObject({ outcome: 'interrupted', lastMessageId: 'turn:0' });
    expect(sent('session/prompt')).toEqual([]);

    const failed = (await turn(backend, id, 'now fail')).end;
    expect(failed).toMatchObject({ outcome: 'failed', error: 'model down' });
    expect(failed).not.toHaveProperty('errorCode');
    expect((await turn(backend, id, 'broke')).end).toMatchObject({ outcome: 'failed', error: "You're out of Vibe allowance.", errorCode: 'balance' });
    const hung = turn(backend, id, 'hang');
    expect(await waitFor(() => prompts().includes('hang'))).toBe(true);
    await backend.interrupt(id);
    expect((await hung).end).toMatchObject({ outcome: 'interrupted' });

    const stuck = turn(backend, id, 'stuck');
    expect(await waitFor(() => prompts().includes('stuck'))).toBe(true);
    await backend.interrupt(id);
    expect((await stuck).end).toMatchObject({ outcome: 'interrupted' }); // the user stopped it: not a failure

    expect((await turn(backend, id, 'exit')).end).toMatchObject({ outcome: 'failed', error: expect.stringContaining('exited (7)') });
    expect((await turn(backend, id, 'go on')).end).toMatchObject({ outcome: 'succeeded' });
    expect(sent('session/resume')).toHaveLength(1);
  });

  it('says so when Vibe or the model isn’t there', async () => {
    const ws = tmp();
    const missing = await createBackend('vibe', { bin: join(ws, 'vibe'), project: ws });
    const a = await missing.createSession({ directory: ws });
    expect((await turn(missing, a.id, 'hi')).end).toMatchObject({ outcome: 'failed', error: expect.stringContaining('vibe-acp could not be started') });
    const { backend } = await start(ws, 'no-such-model');
    const b = await backend.createSession({ directory: ws });
    expect((await turn(backend, b.id, 'hi')).end).toMatchObject({ outcome: 'failed', error: 'Unknown model: no-such-model' });
  });
});
