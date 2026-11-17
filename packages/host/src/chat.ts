// The chat bridge: the phone's chat sheet <-> agent backend <-> checkpoints.
//
//   device chat message -> agent turn (events streamed back to the phone)
//   turn end            -> pre-checks (type check + smoke render, optional) -> host.checkpoint
//                          (compile, git commit, push to device; plugins that fail a pre-check are held back)
//   pre-check problems  -> sent back to the agent automatically, like compile errors
//   compile errors      -> sent back to the agent automatically (up to maxFixes extra turns)
//   device crash        -> the render error is sent back to the agent automatically as well
//   rollback            -> host.rollback + fork the agent session at the checkpoint's message
//   stop (from phone)   -> interrupt the agent; no fix rounds follow. What it changed so far is checked
//                          and committed like any turn, so undo takes it back
//   undo (from phone)   -> rollback to where the latest change started (all its fix rounds); see host.history()
//   agent question      -> the turn pauses; the phone shows the question and sends an answer (or the
//                          user types a message instead, which answers it or is passed on to the agent)
//   images              -> saved by the host (attachments.ts); the backend gets them with the prompt,
//                          or, if it can't take images, the prompt names the files for its read tool
//
// The bridge only uses the AgentBackend interface (agent/backend.ts).
import { ROOT, summarize, type ChatEventBody, type Question, type QuestionValue, type Summary } from '@shapeshift/protocol';
import { IDLE, isBusy, patchTurn, startTurn, UNDOING, type Activity } from './activity.ts';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentBackend, PromptImage, TurnEnd } from './agent/backend.ts';
import type { Attachment } from './attachments.ts';
import { excludeFromGit, nativeModulesSection, skillsFor, writeSkills } from './agent/skills.ts';
import { signatureOf, type Feedback, type FeedbackProblem } from './feedback.ts';
import type { CheckpointResult, Host, HostEvent, RollbackResult } from './host.ts';
import type { PrecheckProblem, PrecheckResult } from './precheck/types.ts';

const INSTRUCTIONS = fileURLToPath(new URL('./agent/AGENTS.md', import.meta.url));
// AGENTS.md's rule about asking the user, for harnesses with and without a question tool.
const QUESTIONS_TOOL =
  'If you need a decision from the user, use the question tool and offer a few options; they answer\n' +
  "  on their phone and your turn carries on. Don't ask what you can reasonably decide yourself.";
const QUESTIONS_REPLY =
  'If you need a decision from the user, ask it as the last line of your reply (with a few options)\n' +
  "  and don't change the app in that reply; they answer in their next message. Don't ask what you can\n" +
  '  reasonably decide yourself.';

/** What the chat sheet shows: a protocol chat event, before the host numbers and sends it. */
export type ChatEmit = ChatEventBody;

export interface TurnResult {
  turn: number;
  outcome: TurnEnd['outcome'];
  /** Whether the plugins changed (a turn that only asked or answered something changes nothing). */
  changed: boolean;
  error: string | undefined;
  commit: string;
  lock: Record<string, string>;
  /** Title and details of the change, from the agent's reply (also stored in the checkpoint). */
  summary: Summary;
  errors: Record<string, string[]>;
  held: string[];
  fixes: number;
  ms: number;
  /** The user stopped the turn (outcome 'interrupted'). */
  stopped?: boolean;
}

export interface ChatOptions {
  host: Host;
  backend: AgentBackend;
  /** Automatic fix rounds per turn. */
  maxFixes?: number;
  /** How long to wait for connected devices to report a crash of the new version. */
  deviceWaitMs?: number;
  feedback?: Feedback | null;
  /** e.g. (dir) => precheckWorkspace(dir, ...) */
  precheck?: ((dir: string) => Promise<Pick<PrecheckResult, 'problems'> & { ms?: { total?: number } }>) | null;
  log?: (msg: string) => void;
}

type Problem = FeedbackProblem & { plugin?: string | undefined };

const DEVICE_KINDS: Record<string, string> = { 'render-error': 'render', 'load-failed': 'load', 'data-migration-failed': 'data-migration' };

export type Chat = ReturnType<typeof createChat>;

/** An answer as the chat shows it: option labels instead of values, Yes/No for booleans. */
export function answerText(q: Question, answer: Record<string, QuestionValue>) {
  const show = (key: string) => {
    const f = q.fields.find((x) => x.key === key);
    const label = (v: string) => f?.options?.find((o) => o.value === v)?.label ?? v;
    const v = answer[key];
    if (Array.isArray(v)) return v.map(label).join(', ');
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return v === undefined ? '' : label(String(v));
  };
  const keys = Object.keys(answer);
  if (keys.length === 1) return show(keys[0]!);
  return keys.map((k) => `${q.fields.find((x) => x.key === k)?.title ?? k}: ${show(k)}`).join('\n');
}

export function createChat({ host, backend, maxFixes = 2, deviceWaitMs = 2500, feedback = null, precheck = null, log = () => {} }: ChatOptions) {
  const directory = host.dir;
  // Workspace instructions (agent/AGENTS.md), in the file the harness reads: AGENTS.md, or CLAUDE.md
  // for Claude Code. The file is ours (the agent only changes plugins/): it's replaced when a new host
  // ships new rules, and again after a rollback, which would otherwise bring back the version from
  // that checkpoint. Native modules: one skill each in the workspace, and a short list of them here.
  const skills = skillsFor(host.project.nativeManifest ?? {});
  writeSkills(directory, skills, backend.files.skills);
  const instructions = readFileSync(INSTRUCTIONS, 'utf8')
    .replace('{{native-modules}}', nativeModulesSection(skills))
    .replace('{{questions}}', backend.answer ? QUESTIONS_TOOL : QUESTIONS_REPLY);
  const workspaceInstructions = join(directory, backend.files.instructions);
  if (backend.files.instructions !== 'AGENTS.md') excludeFromGit(directory, backend.files.instructions);
  const writeInstructions = () => {
    if (!existsSync(workspaceInstructions) || readFileSync(workspaceInstructions, 'utf8') !== instructions) {
      writeFileSync(workspaceInstructions, instructions);
    }
  };
  writeInstructions();

  // Anonymous crash feedback (feedback.ts): which instructions version produced which problems.
  if (feedback) {
    const given = { ...feedback.context };
    Object.assign(
      feedback.context,
      {
        backend: backend.name,
        model: backend.model ? `${backend.model.providerID}/${backend.model.id}` : undefined,
        promptVersion: createHash('sha256').update(instructions).digest('hex').slice(0, 12),
      },
      given,
    );
  }
  const readLock = (): Record<string, string> => {
    try {
      return JSON.parse(readFileSync(join(directory, 'plugins.lock.json'), 'utf8'));
    } catch {
      return {};
    }
  };
  const sameLock = (a: Record<string, string>, b: Record<string, string>) =>
    Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
  const pluginSource = (name: string | undefined) => {
    try {
      return readFileSync(join(directory, 'plugins', String(name), 'index.tsx'), 'utf8');
    } catch {
      return '';
    }
  };

  let sessionId: string | null = null;
  // The phone's language, told to the agent at the start of a session and whenever it changes
  // (AGENTS.md says what to do with it). Null after a reset or fork, so the next prompt repeats it.
  let toldLocale: string | null = null;
  // Turn numbers carry on across host restarts (they label checkpoints; grouping uses Shapeshift-Base).
  let turn = Math.max(0, ...host.checkpoints().map((c) => Number(c.turn) || 0));
  // What the bridge is doing (activity.ts). Only setActivity changes it; the host's busy follows.
  let activity: Activity = IDLE;
  const setActivity = (next: Activity) => {
    activity = next;
    host.busy = isBusy(next);
  };
  const updateTurn = (patch: Parameters<typeof patchTurn>[1]) => setActivity(patchTurn(activity, patch));
  const running = () => (activity.kind === 'turn' ? activity : null);
  const openQuestion = () => running()?.question ?? null;
  const stopping = () => !!running()?.stopping;
  const listeners = new Set<(ev: ChatEmit) => void>();
  const transcript: ChatEmit[] = []; // everything emitted, for tests / a chat history screen
  let offDevice: (() => void) | null = null; // attach()'s device listener

  function emit(ev: ChatEmit) {
    transcript.push(ev);
    host.broadcast({ t: 'chat', ...ev });
    for (const fn of listeners) fn(ev);
  }

  /**
   * What the prompt says about attached images. Always the paths: they stay in the conversation, so
   * the agent (and a conversation replayed after a rollback) can open them again later.
   */
  function imagesNote(images: Attachment[], native: boolean) {
    if (!images.length) return '';
    const paths = images.map((i) => i.path).join(', ');
    const what = images.length === 1 ? 'an image' : `${images.length} images`;
    return native
      ? `[The user attached ${what} to this message: ${paths}]`
      : `[The user attached ${what} to this message: ${paths}. Open each with your file-reading tool and look at it before you start.]`;
  }

  async function runAgent(text: string, images: Attachment[] = []): Promise<TurnEnd & { reply: string }> {
    if (!sessionId) sessionId = (await backend.createSession({ directory })).id;
    const native = !!backend.images && images.length > 0;
    if (images.length) text = [text, imagesNote(images, native)].filter(Boolean).join('\n\n');
    if (host.locale && host.locale !== toldLocale) {
      text = `[Phone language: ${host.locale}]\n\n${text}`;
      toldLocale = host.locale;
    }
    let reply = '';
    let end: TurnEnd | undefined;
    if (stopping()) return { type: 'turn-end', outcome: 'interrupted', reply };
    const id = sessionId;
    updateTurn({ prompting: false });
    const prompt = native
      ? backend.prompt(id, text, images.map((i): PromptImage => ({ path: join(directory, i.path), mime: i.mime })))
      : backend.prompt(id, text);
    for await (const ev of prompt) {
      if (!running()?.prompting) {
        updateTurn({ prompting: true });
        // Stopped before the backend had a turn to interrupt: interrupt it now.
        if (stopping()) backend.interrupt(id).catch((e) => log('interrupt failed: ' + e));
      }
      if (ev.type === 'text') {
        reply += ev.delta;
        emit({ type: 'text', turn, delta: ev.delta });
      } else if (ev.type === 'tool' && ev.status === 'called') {
        emit({ type: 'tool', turn, name: ev.name, ...(ev.path && { path: ev.path }) });
      } else if (ev.type === 'question') {
        if (!backend.answer) {
          // A backend that can ask but not take answers would hang the turn.
          await backend.dismiss?.(sessionId, ev.question.id, 'Questions are not supported; decide yourself.');
          continue;
        }
        reply = ''; // what the agent says after the answer is what the turn did
        updateTurn({ question: { ...ev.question, turn } });
        log(`question ${ev.question.id}: ${ev.question.title}`);
        emit({ type: 'question', turn, id: ev.question.id, title: ev.question.title, fields: ev.question.fields });
        emit({ type: 'status', turn, phase: 'waiting', text: 'Waiting for your answer…' });
      } else if (ev.type === 'turn-end') end = ev;
    }
    updateTurn({ question: null, prompting: false });
    return { ...(end ?? { type: 'turn-end', outcome: 'failed', error: 'the agent ended without a turn-end event' }), reply };
  }

  // Pre-checks before anything is pushed: hold = { plugin: [messages] } and structured problems.
  const pluginOfProblem = (p: PrecheckProblem) => p.plugin ?? String(p.file ?? '').match(/(?:^|\/)plugins\/([^/]+)\//)?.[1];
  async function runPrecheck(): Promise<{ hold: Record<string, string[]>; problems: Problem[] }> {
    if (!precheck || !existsSync(join(directory, 'plugins'))) return { hold: {}, problems: [] };
    try {
      const r = await precheck(directory);
      const hold: Record<string, string[]> = {};
      const problems: Problem[] = [];
      for (const p of r.problems ?? []) {
        if (p.kind === 'compile') continue; // the checkpoint reports compile errors itself
        const plugin = pluginOfProblem(p);
        const where = p.file ? `${p.file}${p.line ? ':' + p.line : ''}: ` : '';
        const msg = `${where}${p.message}${p.during && p.during !== 'first render' ? ` (during ${p.during})` : ''}`;
        problems.push({ source: 'precheck', kind: p.kind, message: p.message, code: p.code, during: p.during, plugin });
        if (plugin) (hold[plugin] ??= []).push(`[${p.kind}] ${msg}`);
      }
      log(`precheck: ${problems.length} problem(s) in ${r.ms?.total ?? '?'} ms`);
      return { hold, problems };
    } catch (e) {
      log('precheck failed to run (pushing without it): ' + ((e as Error).stack ?? e));
      return { hold: {}, problems: [] };
    }
  }

  /** Wait for connected devices to load the new version and survive the health window. */
  async function deviceErrorsFor(cp: CheckpointResult, since: number) {
    const hashes = new Set(Object.values(cp.lock));
    const deadline = Date.now() + deviceWaitMs;
    const isCrash = (e: HostEvent): e is Extract<HostEvent, { t: 'event' }> =>
      e.t === 'event' && e.at >= since && (e.type === 'render-error' || e.type === 'load-failed') && !!e.hash && hashes.has(e.hash);
    while (Date.now() < deadline) {
      const errs = host.deviceLog.filter(isCrash);
      if (errs.length) return errs;
      await new Promise((r) => setTimeout(r, 50));
    }
    return [];
  }

  const chat = {
    get sessionId() {
      return sessionId;
    },
    /** What the bridge is doing now (activity.ts). */
    get activity() {
      return activity;
    },
    transcript,
    on(fn: (ev: ChatEmit) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },

    async send(text: string, images: Attachment[] = []): Promise<TurnResult | null> {
      const q = openQuestion();
      if (q) {
        // Typed instead of tapping an option: that's the answer to a one-field question; otherwise
        // the question is dropped and the agent gets the message.
        const only = q.fields.length === 1 && q.fields[0]!.type === 'string' ? q.fields[0]! : null;
        if (only) await chat.answer(q.id, { [only.key]: text }, undefined, images);
        else await chat.answer(q.id, null, text, images);
        return null;
      }
      if (isBusy(activity)) {
        emit({ type: 'error', message: 'The agent is still working on the previous message.' });
        return null;
      }
      setActivity(startTurn(++turn));
      const t0 = Date.now();
      try {
        emit({ type: 'user', turn, text, ...(images.length && { images: images.map((i) => ({ id: i.id })) }) });
        emit({ type: 'status', turn, phase: 'working', text: 'Working…' });
        const lockBefore = readLock();
        const base = host.head();
        let end = await runAgent(text, images);
        let summary = summarize(end.reply);
        const checkAndCommit = async (prompt: string) => {
          if (precheck) emit({ type: 'status', turn, phase: 'checking', text: 'Checking…' });
          const pre = await runPrecheck();
          const c = await host.checkpoint({
            turn,
            prompt,
            session: `${backend.name}:${sessionId}`,
            message: end.lastMessageId,
            hold: pre.hold,
            base,
            title: summary.title,
            summary: summary.details.join('. '),
          });
          return { ...c, pre };
        };
        let since = Date.now();
        let cp = await checkAndCommit(text);
        let fixes = 0;
        const seen = new Map<string, Problem>(); // signature -> problem, for feedback
        let lastRound = new Set<string>();
        for (;;) {
          const compileErrors = Object.entries(cp.errors).map(([n, es]) => `plugins/${n}: ${es.join('; ')}`);
          const deviceRaw = compileErrors.length || stopping() ? [] : await deviceErrorsFor(cp, since);
          const deviceErrors = deviceRaw.map((e) => `plugin "${e.name}" crashed on the phone: ${e.error}`);
          const problems = [...compileErrors, ...deviceErrors];
          const structured: Problem[] = [
            ...Object.entries(cp.errors)
              .filter(([n]) => !cp.pre.hold[n])
              .flatMap(([n, es]) => es.map((m) => ({ source: 'compile', kind: 'compile', message: m, plugin: n }))),
            ...cp.pre.problems,
            ...deviceRaw.map((e) => ({ source: 'device', kind: DEVICE_KINDS[e.type] ?? e.type, message: e.error, plugin: e.name })),
          ];
          lastRound = new Set(structured.map(signatureOf));
          for (const p of structured) if (!seen.has(signatureOf(p))) seen.set(signatureOf(p), p);
          if (!problems.length || fixes >= maxFixes || end.outcome !== 'succeeded' || stopping()) break;
          fixes++;
          emit({ type: 'status', turn, phase: 'fixing', text: 'Fixing…', detail: problems.join(' | ') });
          end = await runAgent(
            'Your last change did not work. ' +
              (compileErrors.length
                ? Object.keys(cp.pre.hold).length
                  ? 'The Shapeshift checks (compiler, type check, test render with React Native) rejected it, so the phone still runs the previous version:\n'
                  : 'The Shapeshift compiler rejected it, so the phone still runs the previous version:\n'
                : 'It compiled, but crashed on the phone and was rolled back automatically:\n') +
              problems.map((p) => '- ' + p).join('\n') +
              '\nFix it.',
          );
          // The fix reply summarizes the whole change again (AGENTS.md); a reply without bullets
          // ("Fixed it.") only replaces a missing title.
          if (/^\s*[-*•]\s/m.test(end.reply) || !summary.title || summary.title === summarize('').title) summary = summarize(end.reply);
          since = Date.now();
          cp = await checkAndCommit(`${text} (fix ${fixes})`);
        }
        if (feedback) {
          for (const [sig, p] of seen) feedback.record({ ...p, pluginSource: pluginSource(p.plugin), resolved: !lastRound.has(sig), rounds: fixes });
          feedback.flush().catch(() => {});
        }
        const stopped = stopping();
        const result: TurnResult = {
          turn,
          outcome: stopped ? 'interrupted' : end.outcome,
          ...(stopped ? { stopped: true } : {}),
          changed: !sameLock(lockBefore, cp.lock),
          error: end.error,
          commit: cp.commit,
          lock: cp.lock,
          summary,
          errors: cp.errors,
          held: Object.keys(cp.pre.hold),
          fixes,
          ms: Date.now() - t0,
        };
        emit({ type: 'turn-end', ...result });
        return result;
      } catch (e) {
        emit({ type: 'error', turn, message: String((e as Error).message ?? e) });
        throw e;
      } finally {
        setActivity(IDLE);
      }
    },

    /**
     * Stop the running agent turn. The turn still ends normally (turn-end with `stopped`): what the
     * agent changed so far goes through the checks and becomes a checkpoint, so undo takes it back.
     * Returns false when no turn is running.
     */
    async stop() {
      const current = running();
      if (!current) return false;
      if (current.stopping) return true;
      updateTurn({ stopping: true, question: null });
      log(`turn ${turn}: stopped by the user`);
      emit({ type: 'status', turn, phase: 'stopping', text: 'Stopping…' });
      // A question the turn waits on is dropped with it; the interrupt ends the wait.
      const q = current.question;
      if (q) {
        emit({ type: 'answered', turn: q.turn, id: q.id, cancelled: true });
        if (sessionId) await backend.dismiss?.(sessionId, q.id, 'The user stopped the turn.').catch((e) => log('dismiss failed: ' + e));
      }
      if (sessionId && running()?.prompting) await backend.interrupt(sessionId).catch((e) => log('interrupt failed: ' + e));
      return true;
    },

    /**
     * The user's answer to the open question; the waiting turn carries on. `answer` null drops the
     * question, and `said` (what the user typed instead) is passed on to the agent. Images attached to
     * a typed answer go along as paths (an answer can't carry images).
     */
    async answer(id: string, answer: Record<string, QuestionValue> | null, said?: string, images: Attachment[] = []) {
      const q = openQuestion();
      if (!q || q.id !== id || !sessionId) {
        emit({ type: 'answered', id, cancelled: true });
        emit({ type: 'error', message: 'That question is no longer open.' });
        return;
      }
      updateTurn({ question: null });
      const note = imagesNote(images, false);
      const withNote = (s: string) => [s, note].filter(Boolean).join('\n\n');
      const first = answer && Object.keys(answer)[0];
      const toAgent = answer && first && note ? { ...answer, [first]: withNote(String(answer[first])) } : answer;
      try {
        if (toAgent) await backend.answer!(sessionId, id, toAgent);
        else await backend.dismiss?.(sessionId, id, said || note ? `The user didn't answer the form and wrote instead: ${withNote(said ?? '')}` : undefined);
      } catch (e) {
        log('answering failed: ' + e);
        emit({ type: 'answered', turn: q.turn, id, cancelled: true });
        emit({ type: 'error', turn: q.turn, message: 'Couldn’t pass your answer on: ' + ((e as Error).message ?? e) });
        return;
      }
      emit({
        type: 'answered',
        turn: q.turn,
        id,
        text: answer ? answerText(q, answer) : (said ?? ''),
        ...(!answer && { cancelled: true }),
        ...(images.length && { images: images.map((i) => ({ id: i.id })) }),
      });
      emit({ type: 'status', turn: q.turn, phase: 'working', text: 'Working…' });
    },

    /**
     * Code and conversation go back together: files via git, the agent's memory via a fork of its
     * session that ends at the checkpoint's last message. The old session stays (redo).
     */
    async rollback(commit: string): Promise<RollbackResult & { sessionId: string | null }> {
      const r = await host.rollback(commit);
      writeInstructions();
      // Stored as "<backend>:<session id>"; a session of another harness can't be continued.
      const session = r.conversation.session ?? '';
      const backendName = session.slice(0, session.indexOf(':'));
      const sid = session.slice(session.indexOf(':') + 1);
      if (backendName === backend.name && sid) {
        const upTo = r.conversation.message;
        sessionId = upTo ? (await backend.fork(sid, { upTo })).id : sid;
        toldLocale = null;
      }
      // Where the app is now, as the phone's checkpoint list names it.
      const h = host.history();
      const now = h.checkpoints.find((c) => c.id === h.current);
      emit({ type: 'rolled-back', commit: r.commit, to: commit, sessionId, current: h.current, ...(now && { title: now.title }) });
      return { ...r, sessionId };
    },

    /**
     * Undo the latest agent turn (all of its fix rounds). Undoing right after an undo restores the
     * state before that undo (redo), since every rollback is itself a commit.
     */
    async undo() {
      if (isBusy(activity)) {
        emit({ type: 'error', message: 'The agent is still working; undo when it is done.' });
        return null;
      }
      const target = host.history().undoCommit;
      if (!target) {
        emit({ type: 'error', message: 'Nothing to undo.' });
        return null;
      }
      setActivity(UNDOING);
      try {
        emit({ type: 'status', phase: 'undoing', text: 'Undoing…' });
        return await chat.rollback(target);
      } catch (e) {
        emit({ type: 'error', message: 'Undo failed: ' + ((e as Error).message ?? e) });
        throw e;
      } finally {
        setActivity(IDLE);
      }
    },

    /**
     * Start from scratch: no plugins on the phone, and the next message starts a new agent
     * session. Undo right after a reset brings the plugins and the conversation back.
     */
    reset() {
      if (isBusy(activity)) {
        emit({ type: 'error', message: 'The agent is still working; reset when it is done.' });
        return null;
      }
      const r = host.reset();
      sessionId = null;
      toldLocale = null;
      emit({ type: 'status', phase: 'reset', text: 'Workspace reset: starting from scratch.' });
      return r;
    },

    attach() {
      host.onChat = (_deviceId, text, images) => {
        chat.send(text, images).catch((e) => log('turn failed: ' + e));
      };
      host.onAnswer = (_deviceId, id, answer) => {
        chat.answer(id, answer).catch((e) => log('answer failed: ' + e));
      };
      host.onStop = () => {
        chat.stop().catch((e) => log('stop failed: ' + e));
      };
      host.onUndo = () => {
        chat.undo().catch((e) => log('undo failed: ' + e));
      };
      host.onReset = () => {
        try {
          const r = chat.reset();
          if (r) log(`workspace reset from the phone (commit ${r.commit.slice(0, 8)})`);
        } catch (e) {
          log('reset failed: ' + (e as Error).message);
          emit({ type: 'error', message: 'Reset failed: ' + ((e as Error).message ?? e) });
        }
      };
      // Crashes while the user is just using the app (no agent turn running) are reported too.
      if (feedback) {
        offDevice = host.on((e) => {
          if (isBusy(activity) || e.t !== 'event' || !DEVICE_KINDS[e.type]) return;
          feedback.record({ source: 'device', kind: DEVICE_KINDS[e.type]!, message: e.error, pluginSource: pluginSource(e.name), during: 'use' });
        });
      }
    },

    /** Stop handling the phone's messages (the host switches to another workspace). */
    detach() {
      host.onChat = host.onAnswer = host.onStop = host.onUndo = host.onReset = null;
      offDevice?.();
      offDevice = null;
    },
  };
  return chat;
}
