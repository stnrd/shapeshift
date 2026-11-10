// The agent harness adapters (src/agent/): the registry, each adapter's event mapping, and the pi
// and Codex adapters end to end against stand-in binaries (test/fixtures/fake-pi.mjs, fake-codex.mjs).
// Claude Code is only covered by its mapping here: it needs a logged-in Claude Code to run.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { answersOf, askToQuestion, mapClaudeMessage } from '../src/agent/claude.ts';
import { mapCodexEvent } from '../src/agent/codex.ts';
import { mapPiEvent, piOutcome } from '../src/agent/pi.ts';
import { createBackend, isHarness, parseModel } from '../src/agent/registry.ts';
import { replayStore } from '../src/agent/replay.ts';
import { fixture } from './helpers.ts';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'shapeshift-agents-'));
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
    expect(['opencode', 'claude', 'codex', 'pi'].every(isHarness)).toBe(true);
    expect(isHarness('toString')).toBe(false);
  });

  it('reads provider/id, or an id for the harness’s own provider', () => {
    expect(parseModel('pi', 'deepseek/deepseek-chat')).toEqual({ providerID: 'deepseek', id: 'deepseek-chat' });
    expect(parseModel('opencode', 'openrouter/qwen/qwen3-coder')).toEqual({ providerID: 'openrouter', id: 'qwen/qwen3-coder' });
    expect(parseModel('claude', 'claude-sonnet-x')).toEqual({ providerID: 'anthropic', id: 'claude-sonnet-x' });
    expect(parseModel('opencode', undefined)).toEqual({ providerID: 'opencode', id: 'glm-5.3-flash-free' });
    expect(parseModel('codex', undefined)).toBeUndefined();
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
    expect(q).toEqual({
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
  });
});

describe('pi over RPC (fake pi)', () => {
  it('runs turns, forks back to an earlier one, and keeps the person’s own skills out', async () => {
    const ws = tmp();
    const log = join(ws, 'pi.log');
    const backend = await createBackend('pi', { bin: fixture('fake-pi.mjs'), workspace: ws, env: { FAKE_PI_LOG: log }, model: 'deepseek/deepseek-chat' });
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
    const backend = await createBackend('codex', { bin: fixture('fake-codex.mjs'), workspace: ws, env: { FAKE_CODEX_LOG: log }, model: 'gpt-x' });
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
  });
});
