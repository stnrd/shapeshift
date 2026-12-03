// The agent harness adapters (src/agent/): the registry, each adapter's event mapping, and the pi
// and Codex adapters end to end against stand-in binaries (test/fixtures/fake-pi.mjs, fake-codex.mjs).
// Claude Code is only covered by its mapping here: it needs a logged-in Claude Code to run.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { answersOf, askToQuestion, mapClaudeMessage } from '../src/agent/claude.ts';
import { mapCodexEvent } from '../src/agent/codex.ts';
import { mapPiEvent, piOutcome } from '../src/agent/pi.ts';
import { mapVibeEntry, vibeOutcome } from '../src/agent/vibe.ts';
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
  it('maps messages, reasoning and tool effects (a call and its result, from one entry)', () => {
    expect(mapVibeEntry({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Hi' }] })).toEqual([{ type: 'text', delta: 'Hi' }]);
    expect(mapVibeEntry({ type: 'message', role: 'user', content: [{ type: 'text', text: 'Hi' }] })).toEqual([]);
    expect(mapVibeEntry({ type: 'reasoning', text: 'hm' })).toEqual([{ type: 'reasoning', delta: 'hm' }]);
    expect(mapVibeEntry({ type: 'effect', detail: { toolName: 'edit_file', input: { path: 'p.tsx' } }, state: { status: 'completed' } })).toEqual([
      { type: 'tool', status: 'called', name: 'edit_file', edits: true, path: 'p.tsx' },
      { type: 'tool', status: 'success', name: 'edit_file', path: 'p.tsx' },
    ]);
    expect(mapVibeEntry({ type: 'effect', detail: { toolName: 'bash' }, state: { status: 'failed' } })).toEqual([
      { type: 'tool', status: 'called', name: 'bash', edits: false },
      { type: 'tool', status: 'error', name: 'bash' },
    ]);
    expect(mapVibeEntry({ type: 'notice', level: 'info', message: 'x' })).toEqual([]);
  });

  it('reads the outcome from the exit code, with 3 (a stop) as interrupted', () => {
    expect(vibeOutcome(0, {}, false)).toEqual({ outcome: 'succeeded' });
    expect(vibeOutcome(3, {}, false)).toEqual({ outcome: 'interrupted' });
    expect(vibeOutcome(null, {}, true)).toEqual({ outcome: 'interrupted' });
    expect(vibeOutcome(2, { error: { message: 'model down' } }, false)).toEqual({ outcome: 'failed', error: 'model down' });
    expect(vibeOutcome(1, {}, false)).toEqual({ outcome: 'failed', error: 'vibe exited (1)' });
  });
});

describe('Vibe (fake vibe)', () => {
  it('streams a turn, resumes the session, and replays the conversation into a fork', async () => {
    const ws = tmp();
    const log = join(ws, 'vibe.log');
    const backend = await createBackend('vibe', { bin: fixture('fake-vibe.mjs'), project: ws, env: { FAKE_VIBE_LOG: log }, model: 'mistral_large_2412' });
    const { id } = await backend.createSession({ directory: ws });
    const t1 = await turn(backend, id, 'make a list');
    expect(t1.reply).toBe('Added a list\n\n- with one item');
    expect(t1.tools[0]).toEqual({ type: 'tool', status: 'called', name: 'edit_file', edits: true, path: 'plugins/home/index.tsx' });
    expect(t1.end).toMatchObject({ outcome: 'succeeded', lastMessageId: 'turn:1' });
    expect(t1.tools.at(-1)).toEqual({ type: 'tool', status: 'success', name: 'edit_file', path: 'plugins/home/index.tsx' });
    await turn(backend, id, 'make it blue');
    const fork = await backend.fork(id, { upTo: 'turn:1' });
    await turn(backend, fork.id, 'make it red');

    const runs = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(runs[0].args).toEqual(expect.arrayContaining(['-p', '--output', 'streaming', '--auto-approve', '--trust', '--model', 'mistral_large_2412']));
    expect(runs[0].args).not.toContain('--resume');
    expect(runs[1].args).toContain('--resume'); // the export named the session
    expect(runs[2].args).not.toContain('--resume'); // the fork is a new session...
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
