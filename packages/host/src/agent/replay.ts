// Rollback for harnesses that can't fork a conversation (Codex): the adapter keeps its own
// transcript per session, and a fork is a new, empty harness session whose first prompt starts with
// the conversation so far. The transcript is a file in the adapter's stateDir, so a rollback still
// works after the host restarts (checkpoints store the session id).
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ReplaySession {
  id: string;
  directory: string;
  /** The harness's own id for the conversation, once it has one. */
  native?: string | undefined;
  /** Every turn, oldest first. The first `inherited` came from the session this one was forked from. */
  turns: { user: string; reply: string }[];
  inherited: number;
}

export function replayStore(stateDir: string) {
  mkdirSync(stateDir, { recursive: true });
  const file = (id: string) => join(stateDir, `${id.replace(/[^\w-]/g, '_')}.json`);
  const cache = new Map<string, ReplaySession>();
  const store = {
    create(directory: string): ReplaySession {
      const s: ReplaySession = { id: randomUUID(), directory, turns: [], inherited: 0 };
      store.save(s);
      return s;
    },
    get(id: string): ReplaySession {
      const hit = cache.get(id);
      if (hit) return hit;
      if (!existsSync(file(id))) throw new Error(`unknown agent session ${id}`);
      const s = JSON.parse(readFileSync(file(id), 'utf8')) as ReplaySession;
      cache.set(id, s);
      return s;
    },
    save(s: ReplaySession) {
      cache.set(s.id, s);
      writeFileSync(file(s.id), JSON.stringify(s, null, 2));
    },
    /** Marks the end of the latest turn, for TurnEnd.lastMessageId. */
    marker: (s: ReplaySession) => `turn:${s.turns.length}`,
    /** A new session with the turns up to and including `upTo` (a marker). */
    fork(id: string, upTo: string): ReplaySession {
      const from = store.get(id);
      const n = Number(upTo.match(/^turn:(\d+)$/)?.[1] ?? NaN);
      if (!Number.isInteger(n)) throw new Error(`not a turn marker: ${upTo}`);
      if (n >= from.turns.length) return from;
      const s: ReplaySession = { id: randomUUID(), directory: from.directory, turns: from.turns.slice(0, n), inherited: n };
      store.save(s);
      return s;
    },
    /** What to send for `text`: on a forked session's first prompt, the earlier conversation comes first. */
    input(s: ReplaySession, text: string) {
      if (s.native || !s.inherited) return text;
      const earlier = s.turns
        .slice(0, s.inherited)
        .map((t) => `User: ${t.user}\n\nYou: ${t.reply}`)
        .join('\n\n---\n\n');
      return (
        'This conversation continues an earlier one. The app was rolled back to how it was after the ' +
        'last of these messages; the files in the workspace are that version.\n\n' +
        `<earlier-conversation>\n${earlier}\n</earlier-conversation>\n\n${text}`
      );
    },
  };
  return store;
}
