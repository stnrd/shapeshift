// The conversation of one workspace: what the user and the agent said, and which agent session
// remembers it. It is the one owner of both; the chat bridge adds to it, the host's transport only
// sends it. Kept in a ConversationStore (an append-only JSONL file, or memory for tests), so it
// survives restarts: after one, the next message goes to the same agent session.
//
//   .shapeshift/conversation.jsonl   one record per line (not committed):
//     { "seq": 1, "at": 1700000000000, "entry": { "type": "user", ... } }
//     { "at": 1700000000000, "session": { "backend": "claude-code", "id": "..." } }   (or null)
//
// Nothing is ever removed: undo and reset are entries too, like rollback commits in git.
import type { ChatEntry, NumberedEntry } from '@shapeshift/protocol';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The agent session that holds the conversation: which harness, and its session id there. */
export interface AgentSessionRef {
  backend: string;
  id: string;
}

export type ConversationRecord = NumberedEntry | { at: number; session: AgentSessionRef | null };

export interface ConversationStore {
  load(): ConversationRecord[];
  append(record: ConversationRecord): void;
}

/** Records in memory (tests; a fresh array unless one is given). */
export function memoryConversationStore(records: ConversationRecord[] = []): ConversationStore & { records: ConversationRecord[] } {
  return {
    records,
    load: () => records.slice(),
    append: (r) => void records.push(r),
  };
}

/**
 * Records in a JSONL file, one per line, appended as they come. A line that doesn't parse (the
 * host died while writing it) is skipped.
 */
export function jsonlConversationStore(file: string): ConversationStore {
  return {
    load() {
      if (!existsSync(file)) return [];
      const records: ConversationRecord[] = [];
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          records.push(JSON.parse(line) as ConversationRecord);
        } catch {}
      }
      return records;
    },
    append(record) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(record) + '\n');
    },
  };
}

/**
 * The conversation in `store`. `agentSession` is undefined when no session was ever recorded
 * (a conversation from before this store existed), null after a reset.
 */
export function openConversation(store: ConversationStore, now: () => number = Date.now) {
  const entries: NumberedEntry[] = [];
  let agentSession: AgentSessionRef | null | undefined;
  for (const r of store.load()) {
    if ('entry' in r) entries.push(r);
    else agentSession = r.session;
  }
  return {
    entries: entries as readonly NumberedEntry[],
    get agentSession() {
      return agentSession;
    },
    /** The entries after `seq` (0: all of them). */
    since: (seq: number) => entries.filter((e) => e.seq > seq),
    add(entry: ChatEntry): NumberedEntry {
      const numbered = { seq: (entries.at(-1)?.seq ?? 0) + 1, at: now(), entry };
      store.append(numbered);
      entries.push(numbered);
      return numbered;
    },
    /** The agent session from now on (null: none, the next message starts one). */
    setSession(ref: AgentSessionRef | null) {
      const same = agentSession !== undefined && (ref && agentSession ? ref.backend === agentSession.backend && ref.id === agentSession.id : ref === agentSession);
      if (same) return;
      store.append({ at: now(), session: ref });
      agentSession = ref;
    },
  };
}

export type Conversation = ReturnType<typeof openConversation>;

/** A Shapeshift-Session trailer ("<backend>:<id>") as a session ref; null when it has none. */
export function parseSessionTrailer(trailer: string | undefined): AgentSessionRef | null {
  const i = trailer?.indexOf(':') ?? -1;
  if (!trailer || i <= 0 || i === trailer.length - 1) return null;
  return { backend: trailer.slice(0, i), id: trailer.slice(i + 1) };
}
