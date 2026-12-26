// The conversation (conversation.ts): kept per project, so after a host restart the chat and the
// agent's memory of it carry on. Scripted agent, no LLM.
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { createChat } from '../src/chat.ts';
import { jsonlConversationStore, memoryConversationStore, openConversation, parseSessionTrailer } from '../src/conversation.ts';
import { createHost, type Host } from '../src/host.ts';
import { makeProject, removeProjects } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

afterAll(removeProjects);

describe('the store', () => {
  it('numbers entries from 1 and keeps the latest agent session', () => {
    const store = memoryConversationStore();
    const c = openConversation(store, () => 5);
    expect(c.agentSession).toBeUndefined(); // never recorded
    expect(c.add({ type: 'user', turn: 1, text: 'hi' })).toEqual({ seq: 1, at: 5, entry: { type: 'user', turn: 1, text: 'hi' } });
    c.setSession({ backend: 'fake', id: 's1' });
    c.setSession({ backend: 'fake', id: 's1' }); // unchanged: not written again
    c.add({ type: 'reply', turn: 1, text: 'hello' });
    c.setSession(null);
    expect(store.records).toHaveLength(4);
    const again = openConversation(store);
    expect(again.agentSession).toBeNull();
    expect(again.entries.map((e) => e.seq)).toEqual([1, 2]);
    expect(again.since(1).map((e) => e.entry.type)).toEqual(['reply']);
    expect(again.add({ type: 'reset' }).seq).toBe(3);
  });

  it('a JSONL file survives a reopen, and a torn last line is skipped', () => {
    const { dir } = makeProject();
    const file = join(dir, '.shapeshift', 'conversation.jsonl');
    const c = openConversation(jsonlConversationStore(file));
    c.add({ type: 'user', turn: 1, text: 'make a list' });
    c.setSession({ backend: 'fake', id: 's1' });
    appendFileSync(file, '{"seq":2,"at":1,"entr'); // the host died mid-write
    const again = openConversation(jsonlConversationStore(file));
    expect(again.entries.map((e) => e.entry)).toEqual([{ type: 'user', turn: 1, text: 'make a list' }]);
    expect(again.agentSession).toEqual({ backend: 'fake', id: 's1' });
  });

  it('reads a checkpoint session trailer', () => {
    expect(parseSessionTrailer('claude-code:abc:def')).toEqual({ backend: 'claude-code', id: 'abc:def' });
    expect(parseSessionTrailer(undefined)).toBeNull();
    expect(parseSessionTrailer('no-colon')).toBeNull();
    expect(parseSessionTrailer('fake:')).toBeNull();
  });
});

// A scripted agent that writes a screen per prompt; sessions it knows can be "lost".
function agent(ws: ReturnType<typeof makeProject>) {
  const created: string[] = [];
  const prompted: string[] = []; // "<session> <text>"
  const lost = new Set<string>();
  let n = 0;
  const backend: AgentBackend = {
    name: 'fake',
    files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
    async createSession() {
      created.push('ses_' + (created.length + 1));
      return { id: created.at(-1)! };
    },
    async *prompt(sid, text): AsyncIterable<AgentEvent> {
      if (lost.has(sid)) throw new Error(`unknown session ${sid}`);
      prompted.push(`${sid} ${text}`);
      ws.write('home', screen('v' + ++n));
      yield { type: 'text', delta: 'Version ' + n };
      yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' + n };
    },
    async fork(sid) {
      return { id: sid + '-fork' };
    },
    async interrupt() {},
  };
  return { backend, created, prompted, lost };
}

describe('across host restarts', () => {
  let host: Host | undefined;
  afterEach(async () => {
    await host?.close();
    host = undefined;
  });
  const start = async (ws: ReturnType<typeof makeProject>, backend: AgentBackend) => {
    await host?.close();
    host = await createHost({ dir: ws.dir });
    return createChat({ host, backend, deviceWaitMs: 0 });
  };

  it('the next message goes to the same agent session, and the entries are kept', async () => {
    const ws = makeProject();
    const a = agent(ws);
    await (await start(ws, a.backend)).send('make v1');
    const chat = await start(ws, a.backend); // restart
    expect(chat.sessionId).toBe('ses_1');
    await chat.send('make v2');
    expect(a.created).toEqual(['ses_1']);
    expect(a.prompted).toEqual(['ses_1 make v1', 'ses_1 make v2']);
    const entries = openConversation(jsonlConversationStore(join(ws.dir, '.shapeshift', 'conversation.jsonl'))).entries;
    expect(entries.map((e) => [e.seq, e.entry.type])).toEqual([
      [1, 'user'],
      [2, 'reply'],
      [3, 'turn-end'],
      [4, 'user'],
      [5, 'reply'],
      [6, 'turn-end'],
    ]);
    expect(entries[4]!.entry).toEqual({ type: 'reply', turn: 2, text: 'Version 2' });
    expect(entries[5]!.entry).toMatchObject({ type: 'turn-end', turn: 2, outcome: 'succeeded', changed: true });
    expect(entries[5]!.entry).not.toHaveProperty('lock');
  });

  it('an empty balance after a restart says so and keeps the session, instead of starting a new one', async () => {
    const ws = makeProject();
    const a = agent(ws);
    await (await start(ws, a.backend)).send('make v1');
    const prompt = a.backend.prompt;
    a.backend.prompt = async function* () {
      yield { type: 'turn-end', outcome: 'failed', error: 'no credit', errorCode: 'balance' };
    };
    const chat = await start(ws, a.backend);
    expect(await chat.send('make v2')).toMatchObject({ outcome: 'failed', errorCode: 'balance', changed: false });
    expect(chat.entries.at(-1)!.entry).toMatchObject({ type: 'turn-end', errorCode: 'balance' });
    a.backend.prompt = prompt; // topped up
    expect(await chat.send('make v2')).not.toHaveProperty('errorCode');
    expect(a.created).toEqual(['ses_1']);
  });

  it('after a reset the next message starts a new session, also after a restart', async () => {
    const ws = makeProject();
    const a = agent(ws);
    const chat = await start(ws, a.backend);
    await chat.send('make v1');
    chat.reset();
    const again = await start(ws, a.backend);
    expect(again.sessionId).toBeNull();
    await again.send('make v2');
    expect(a.created).toEqual(['ses_1', 'ses_2']);
  });

  it('/clear starts a new session and an empty chat, and keeps the log', async () => {
    const ws = makeProject();
    const a = agent(ws);
    const chat = await start(ws, a.backend);
    await chat.send('make v1');
    const before = chat.entries.length;
    expect(chat.clear()).toBe(true);
    expect(chat.sessionId).toBeNull();
    expect(chat.snapshot().entries).toEqual([]);
    await chat.send('make v2');
    expect(chat.snapshot().entries.map((e) => e.entry.type)).toEqual(['user', 'reply', 'turn-end']);
    expect(a.created).toEqual(['ses_1', 'ses_2']);
    // The conversation file keeps everything; a restart shows the chat since the clear.
    const again = await start(ws, a.backend);
    expect(again.entries.length).toBe(before + 1 + 3);
    expect(again.snapshot().entries.map((e) => e.entry.type)).toEqual(['user', 'reply', 'turn-end']);
    expect(again.sessionId).toBe('ses_2');
  });

  it('undo forks the session, and the fork is what a restart continues', async () => {
    const ws = makeProject();
    const a = agent(ws);
    const chat = await start(ws, a.backend);
    await chat.send('make v1');
    await chat.send('make v2');
    await chat.undo();
    expect(chat.sessionId).toBe('ses_1-fork');
    const again = await start(ws, a.backend);
    expect(again.sessionId).toBe('ses_1-fork');
  });

  it('a project from before the conversation was kept continues the latest checkpoint\'s session', async () => {
    const ws = makeProject();
    const a = agent(ws);
    await (await start(ws, a.backend)).send('make v1');
    rmSync(join(ws.dir, '.shapeshift', 'conversation.jsonl'));
    expect((await start(ws, a.backend)).sessionId).toBe('ses_1');
  });

  it("a session of another harness isn't continued", async () => {
    const ws = makeProject();
    const a = agent(ws);
    await (await start(ws, a.backend)).send('make v1');
    const other = { ...a.backend, name: 'other' };
    expect((await start(ws, other)).sessionId).toBeNull();
  });

  it('a session the harness lost is replaced by a new one, once', async () => {
    const ws = makeProject();
    const a = agent(ws);
    await (await start(ws, a.backend)).send('make v1');
    a.lost.add('ses_1');
    const chat = await start(ws, a.backend);
    const r = await chat.send('make v2');
    expect(r).toMatchObject({ outcome: 'succeeded' });
    expect(a.prompted.at(-1)).toBe('ses_2 make v2');
    expect(chat.sessionId).toBe('ses_2');
    // A session that fails after it worked is a real error, not a lost session.
    a.lost.add('ses_2');
    await expect(chat.send('make v3')).rejects.toThrow('unknown session ses_2');
  });
});
