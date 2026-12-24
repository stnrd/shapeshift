// The demo's "computer": a host that lives in the app and speaks the device link's protocol
// (@shapeshift/protocol) over a socket made here instead of a WebSocket. The device client pairs
// with it like with a real host, so the rest of the Studio (chat, progress, checkpoints, undo,
// start fresh) doesn't know it is a demo.
//
// It has no agent and no compiler. What a message does comes from a script (script.ts): either a
// change, made of plugins that were compiled when the app was built, or a plain answer. Checkpoints
// follow the real host's rules (packages/host/src/host.ts, history()) and are kept in the store, and
// so is the conversation (like the real host's conversation.jsonl), so the demo is still there after
// the app restarts.
import { ROOT, sign, type ChatEntry, type ChatEvent, type ChatSnapshot, type DeviceMessage, type DeviceStore, type History, type HostMessage, type NumberedEntry, type Socket } from '@shapeshift/runtime';

/** A compiled plugin: its code and the content hash of that code. */
export interface Bundle {
  hash: string;
  code: string;
}

/** What the script does with a message: change the app, or only answer. */
export type Response<App> = { app: App; plugin: string; title: string; details: string[] } | { reply: string };

/** `App` is whatever the script needs to know which plugins make up the app (it is stored as JSON). */
export interface Script<App> {
  /** The app before the first change, and after starting fresh. */
  empty: App;
  /** The demo's first message: the phone sends it after pairing (Welcome), once the user consents. */
  opening(): string;
  /** The plugins of an app: name -> compiled code. */
  plugins(app: App): Record<string, Bundle>;
  respond(app: App, text: string): Response<App>;
  /** The chips above the input after a turn. */
  suggestions(app: App): string[];
}

interface Checkpoint<App> {
  id: string;
  title: string;
  summary: string;
  at: number;
  skipped?: boolean;
  app: App;
}

/** What is kept in the store. `current` and `undo` index `checkpoints`; -1 is the empty app. */
interface Saved<App> {
  secret: string;
  checkpoints: Checkpoint<App>[];
  current: number;
  undo: number | null;
  /** The conversation, sent to the phone on connect. */
  entries: NumberedEntry[];
}

export interface DemoHostOptions<App> {
  script: Script<App>;
  store: DeviceStore;
  /** The pauses that stand in for the agent thinking and writing, in ms. Tests pass zeros. */
  pace?: Partial<typeof PACE>;
}

// A short, fixed stand-in for the agent's work: long enough to see the progress card.
const PACE = { think: 1500, write: 2200, word: 25, undo: 600 };
const PING_MS = 10_000; // the device reconnects after 30 s without a message
const KEY = 'demo';

const randomHex = () => Array.from({ length: 8 }, () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0')).join('');

export function createDemoHost<App>({ script, store, pace: paceOpt }: DemoHostOptions<App>) {
  const pace = { ...PACE, ...paceOpt };
  const fresh = (): Saved<App> => ({ secret: randomHex(), checkpoints: [], current: -1, undo: null, entries: [] });
  let saved = fresh();
  let loaded: Promise<void> | null = null;
  let live: Socket | null = null; // the device's current connection
  let pinger: ReturnType<typeof setInterval> | null = null;
  let busy = false;
  let rev = 0;
  let running: NonNullable<ChatSnapshot['live']> | null = null; // the running turn or undo, for a snapshot
  let turns = 0;
  let pairing = 0; // a turn started under an earlier pairing stops
  let stops = 0; // and so does a turn the user stopped
  let inTurn = false;

  const load = () =>
    (loaded ??= (async () => {
      try {
        const kept = JSON.parse((await store.get(KEY)) ?? 'null') as Saved<App> | null;
        if (kept?.secret) saved = { ...kept, entries: kept.entries ?? [] };
      } catch {}
    })());
  const save = () => store.set(KEY, JSON.stringify(saved)).catch(() => {});
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

  const send = (msg: HostMessage) => live?.onmessage?.({ data: JSON.stringify(msg) });
  const chat = (ev: Omit<ChatEvent, 't'>) => {
    if (running && ev.type === 'text') running.text += ev.delta ?? '';
    if (running && ev.type === 'status' && ev.phase) running.phase = String(ev.phase);
    send({ ...ev, t: 'chat' } as ChatEvent);
  };
  /** A conversation entry: kept, and sent as the chat event the phone gets live (a reply came as text). */
  const add = (entry: ChatEntry & { suggestions?: string[] }) => {
    saved.entries.push({ seq: saved.entries.length + 1, at: Date.now(), entry });
    save();
    if (entry.type === 'reply') {
      if (running) running.text = '';
    } else chat(entry.type === 'reset' ? { type: 'status', phase: 'reset' } : (entry as Omit<ChatEvent, 't'>));
  };
  /** What the agent said so far in the running turn (a stopped turn keeps it). */
  const said = (turn: number) => {
    if (running?.text.trim()) add({ type: 'reply', turn, text: running.text });
  };
  /** How a turn ended, as the conversation keeps it. The demo has no checks, so most fields are empty. */
  const ended = (turn: number, r: { outcome: 'succeeded' | 'interrupted'; changed: boolean; title?: string; details?: string[]; stopped?: boolean }): ChatEntry & { suggestions: string[] } => ({
    type: 'turn-end',
    turn,
    outcome: r.outcome,
    changed: r.changed,
    ...(r.stopped && { stopped: true }),
    commit: idOf(saved.current),
    summary: { title: r.title ?? '', details: r.details ?? [] },
    errors: {},
    held: [],
    fixes: 0,
    ms: 0,
    suggestions: script.suggestions(app()),
  });

  const app = () => saved.checkpoints[saved.current]?.app ?? script.empty;
  const idOf = (i: number) => saved.checkpoints[i]?.id ?? ROOT;
  const bundles = () => script.plugins(app());

  function sendState() {
    const plugins = Object.fromEntries(Object.entries(bundles()).map(([name, b]) => [name, b.hash]));
    send({ t: 'state', rev: ++rev, project: 'demo', checkpoint: idOf(saved.current), plugins });
  }
  function sendHistory() {
    const history: History = {
      t: 'history',
      checkpoints: saved.checkpoints.map(({ app: _, ...c }) => c),
      current: idOf(saved.current),
      undo: saved.undo === null ? null : idOf(saved.undo),
    };
    send(history);
  }

  /** Any checkpoint's code, by hash: the device may ask for a version it no longer has. */
  function codeOf(hash: string) {
    for (const c of saved.checkpoints) for (const b of Object.values(script.plugins(c.app))) if (b.hash === hash) return b.code;
    return null;
  }

  /** Go to a checkpoint (or the empty app); undo then leads back to where the app was. */
  function goTo(index: number) {
    saved.undo = saved.current;
    saved.current = index;
    delete saved.checkpoints[index]?.skipped;
    save();
    sendState();
  }

  async function turn(text: string, images?: { id: string }[]) {
    if (busy) return chat({ type: 'error', message: 'The agent is still working on the previous message.' });
    busy = inTurn = true;
    const mine = pairing;
    const stopped = stops;
    const stale = () => mine !== pairing || stopped !== stops;
    const turn = ++turns;
    try {
      running = { turn, phase: 'working', text: '' };
      add({ type: 'user', turn, text, ...(images?.length && { images: images.map(({ id }) => ({ id })) }) });
      chat({ type: 'status', turn, phase: 'working' });
      const r = script.respond(app(), text);
      await wait(pace.think);
      if (stale()) return;

      if ('reply' in r) {
        // A few words at a time, like a streamed reply.
        const words = r.reply.match(/\S+\s*/g) ?? [];
        for (let i = 0; i < words.length; i += 4) {
          chat({ type: 'text', turn, delta: words.slice(i, i + 4).join('') });
          await wait(pace.word);
          if (stale()) return;
        }
        said(turn);
        add(ended(turn, { outcome: 'succeeded', changed: false }));
        return;
      }

      chat({ type: 'tool', turn, name: 'write', path: `plugins/${r.plugin}/index.tsx` });
      await wait(pace.write);
      if (stale()) return;
      // A change made while on an older checkpoint: the ones after it were skipped over.
      for (const c of saved.checkpoints.slice(saved.current + 1)) c.skipped = true;
      const id = `demo-${saved.checkpoints.length + 1}`;
      saved.checkpoints.push({ id, title: r.title, summary: r.details.join('. '), at: Date.now(), app: r.app });
      goTo(saved.checkpoints.length - 1);
      sendHistory();
      add(ended(turn, { outcome: 'succeeded', changed: true, title: r.title, details: r.details }));
    } finally {
      if (!stale()) {
        busy = inTurn = false;
        running = null;
      }
    }
  }

  /** Stop the running turn: it changes nothing (the demo only changes the app at the end of a turn). */
  async function stop() {
    if (!inTurn) return;
    stops++;
    chat({ type: 'status', turn: turns, phase: 'stopping' });
    await wait(pace.undo);
    busy = inTurn = false;
    said(turns);
    running = null;
    add(ended(turns, { outcome: 'interrupted', changed: false, stopped: true }));
  }

  async function undo() {
    if (busy) return chat({ type: 'error', message: 'The agent is still working; undo when it is done.' });
    if (saved.undo === null) return chat({ type: 'error', message: 'Nothing to undo.' });
    await rollback(saved.undo);
  }

  async function rollbackTo(id: string) {
    if (busy) return chat({ type: 'error', message: 'The agent is still working; try again when it is done.' });
    if (id === ROOT) return reset();
    const to = saved.checkpoints.findIndex((c) => c.id === id);
    if (to < 0) return chat({ type: 'error', message: 'That checkpoint no longer exists.' });
    await rollback(to);
  }

  async function rollback(to: number) {
    busy = true;
    running = { phase: 'undoing', text: '' };
    const mine = pairing;
    chat({ type: 'status', phase: 'undoing' });
    await wait(pace.undo);
    if (mine !== pairing) return;
    busy = false;
    running = null;
    const from = idOf(saved.current);
    goTo(to);
    const title = saved.checkpoints[to]?.title;
    add({ type: 'rolled-back', commit: from, to: idOf(to), current: idOf(to), ...(title && { title }) });
    sendHistory();
  }

  function reset() {
    if (busy) return chat({ type: 'error', message: 'The agent is still working; reset when it is done.' });
    goTo(-1);
    add({ type: 'reset' });
    sendHistory();
  }

  async function receive(msg: DeviceMessage) {
    switch (msg.t) {
      case 'hello': {
        await load();
        // A pairing code starts a new demo (the phone was unpaired, which emptied the store).
        const first = 'pairToken' in msg.auth && !!msg.auth.pairToken;
        if (first) {
          saved = fresh();
          pairing++;
          busy = inTurn = false;
          running = null;
          await save();
        }
        send({ t: 'welcome', ...(first && { secret: saved.secret }), busy, features: ['rollback'] });
        sendState();
        sendHistory();
        send({ t: 'chat-snapshot', entries: saved.entries, ...(running && { live: { ...running } }) });
        break;
      }
      case 'need':
        for (const hash of msg.hashes) {
          const code = codeOf(hash);
          if (code) send({ t: 'code', hash, code, mac: sign(saved.secret, 'code:' + hash) });
        }
        break;
      case 'chat':
        await turn(msg.text, msg.images);
        break;
      case 'undo':
        await undo();
        break;
      case 'rollback':
        await rollbackTo(msg.to);
        break;
      case 'reset':
        reset();
        break;
      case 'stop':
        await stop();
        break;
    }
  }

  return {
    /** A connection to the demo host, for the device client's `connect`. */
    connect(): Socket {
      const socket: Socket = {
        readyState: 1,
        send(data) {
          if (live === socket) receive(JSON.parse(data) as DeviceMessage).catch((e) => console.warn('[shapeshift] demo host failed', e));
        },
        close() {
          if (live !== socket) return;
          live = null;
          socket.readyState = 3;
          if (pinger) clearInterval(pinger);
          pinger = null;
          socket.onclose?.({});
        },
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
      };
      live = socket;
      if (pinger) clearInterval(pinger);
      pinger = setInterval(() => send({ t: 'ping', at: Date.now() }), PING_MS);
      // The client sets its handlers after connect() returns: say hello after that.
      setTimeout(() => live === socket && send({ t: 'challenge', nonce: randomHex(), hostId: 'demo' }), 0);
      return socket;
    },
  };
}
