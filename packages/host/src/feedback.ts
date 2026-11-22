// Anonymous crash feedback: the host tells *our* service which kinds of problems the agent's code
// runs into, so we can improve the agent instructions (AGENTS.md / system prompt) for everyone.
//
//   sources   compile errors and pre-check problems (caught on the host), crashes the phone
//             reported (render-error, load-failed, data-migration-failed), and whether the
//             automatic fix loop solved them
//   sent      a *signature* of the problem, never the problem itself:
//               kind, an error template with every value removed ("Cannot read property <x> of undefined"),
//               the React Native APIs the plugin imports (public names only), the Studio fingerprint,
//               agent backend + model, the version (hash) of AGENTS.md, and the fix outcome
//   never     source code, prompts, chat messages, app/plugin/file names, user data, device ids,
//             error values (property names, strings, numbers), API keys
//
// The phone sends nothing extra: crashes already reach the host over the device link.
// Reports are untrusted input on our side (anyone can post): they feed a human-reviewed summary
// (summarize()), they are never applied to the prompt automatically.

export const FEEDBACK_SCHEMA = 1;

/** A problem as the chat bridge sees it. Only its signature leaves the host. */
export interface FeedbackProblem {
  source: 'compile' | 'precheck' | 'device' | (string & {});
  kind: string;
  message?: string | undefined;
  /** e.g. TS2322 */
  code?: string | undefined;
  /** 'use', 'first render', 'onPress on Pressable#3', ... */
  during?: string | undefined;
  rounds?: number;
  resolved?: boolean;
  pluginSource?: string;
}

export interface FeedbackReport {
  schema: number;
  day: string;
  source: string;
  kind: string;
  code: string | undefined;
  template: string;
  during: string | undefined;
  apis: string[];
  resolved: boolean | undefined;
  rounds: number | undefined;
  studio: string | undefined;
  backend: string | undefined;
  model: string | undefined;
  promptVersion: string | undefined;
  signature: string;
}

/** Non-identifying context sent with every report. */
export interface FeedbackContext {
  studio?: string | undefined;
  backend?: string | undefined;
  model?: string | undefined;
  promptVersion?: string | undefined;
}

/** Error text -> template. Anything that could carry user code or data is replaced. */
export function errorTemplate(message: unknown) {
  return (
    String(message ?? '')
      .split('\n')[0]!
      .replace(/(https?|file):\/\/\S+/g, '<url>')
      .replace(/(\/[\w.@-]+)+(:\d+(:\d+)?)?/g, '<path>')
      .replace(/(["'`])(?:(?!\1).)*\1/g, '<x>') // quoted values: property names, strings, module names
      .replace(/\b\d+(\.\d+)?\b/g, '<n>')
      // user identifiers in engine messages: "w.details is undefined", "myVar is not defined"
      .replace(/\b(?!(undefined|null)\b)[a-zA-Z_$][\w$]*(\.[a-zA-Z_$][\w$]*)*(\(\))?(?= is (not|undefined|null))/g, '<expr>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
  );
}

function phaseOf(during: string | undefined) {
  if (!during) return undefined;
  if (during === 'use') return 'use'; // crash while the user was using the app, not during an agent turn
  const handler = String(during).match(/\bon[A-Z]\w+/);
  return handler ? handler[0] : /render/.test(during) ? 'render' : undefined;
}

/** Public React Native API names the plugin imports (no user identifiers). */
export function rnApis(source: string | undefined) {
  const names = new Set<string>();
  const src = String(source ?? '');
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]react-native['"]/g)) {
    for (const part of m[1]!.split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]!.replace(/^type\s+/, '');
      if (/^[A-Za-z]\w*$/.test(name)) names.add(name);
    }
  }
  if (/from\s*['"]@shapeshift\/runtime['"]/.test(src)) {
    for (const h of ['useData', 'useShellState', 'useNavigation', 'useParams', 'useSafeAreaInsets']) if (new RegExp(`\\b${h}\\b`).test(src)) names.add('shapeshift.' + h);
  }
  return [...names].sort();
}

/** Stable id for "the same problem": kind + template (+ TS code). */
export function signatureOf(p: Pick<FeedbackProblem, 'kind' | 'code' | 'message'>) {
  return [p.kind, p.code ?? '', errorTemplate(p.message)].join('|');
}

export interface FeedbackOptions {
  /** 'off' sends nothing (the default for self-hosted). */
  mode?: 'off' | 'crashes';
  /** Our collector URL. */
  endpoint?: string;
  context?: FeedbackContext;
  /** Defaults to a fetch POST. */
  send?: (url: string, body: { reports: FeedbackReport[] }) => Promise<void>;
  maxBatch?: number;
  log?: (msg: string) => void;
}

export type Feedback = ReturnType<typeof createFeedback>;

export function createFeedback({ mode = 'off', endpoint, context: initial = {}, send, maxBatch = 50, log = () => {} }: FeedbackOptions = {}) {
  const queue: FeedbackReport[] = [];
  const context: FeedbackContext = { ...initial };
  const post =
    send ??
    (async (url: string, body: { reports: FeedbackReport[] }) => {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error('feedback endpoint: ' + r.status);
    });

  return {
    /** The chat bridge fills in backend, model and promptVersion. */
    context,
    get mode() {
      return mode;
    },
    set mode(m: 'off' | 'crashes') {
      mode = m;
      if (m === 'off') queue.length = 0;
    },
    queue,

    record(p: FeedbackProblem): FeedbackReport | null {
      if (mode === 'off') return null;
      const report: FeedbackReport = {
        schema: FEEDBACK_SCHEMA,
        day: new Date().toISOString().slice(0, 10), // day only, no timestamps that could be correlated
        source: p.source,
        kind: p.kind,
        code: p.code ?? undefined,
        template: errorTemplate(p.message),
        during: phaseOf(p.during), // 'render' or the handler prop ('onPress'), never component names
        apis: rnApis(p.pluginSource),
        resolved: p.resolved, // fixed by the automatic fix loop?
        rounds: p.rounds, // fix rounds used
        studio: context.studio,
        backend: context.backend,
        model: context.model,
        promptVersion: context.promptVersion,
        signature: signatureOf(p),
      };
      queue.push(report);
      if (queue.length > 500) queue.splice(0, queue.length - 500); // offline: keep the newest
      return report;
    },

    async flush() {
      if (mode === 'off' || !queue.length || !endpoint) return 0;
      const batch = queue.splice(0, maxBatch);
      try {
        await post(endpoint, { reports: batch });
        return batch.length;
      } catch (e) {
        queue.unshift(...batch); // retry later; never block the user's chat on telemetry
        log('feedback not sent: ' + (e as Error).message);
        return 0;
      }
    },
  };
}

// Our side: group reports into a ranked list for the person who maintains AGENTS.md. Known
// signatures come with a suggested rule; the rest are marked for review. Measuring per
// promptVersion shows whether a rule change actually reduced a problem.
const KNOWN_RULES: [RegExp, string][] = [
  [/^raw-text\|/, 'All text must be inside <Text>. Never put a string or number directly inside <View>, also not via {cond && value}.'],
  [/^react\|.*key/, 'Every element produced by .map() needs a unique, stable key prop (an id, not the index).'],
  [/^render\|.*Too many re-renders/, 'Never call a state setter during render; update state in event handlers or useEffect.'],
  [/^render\|.*migrat/, 'When raising a useData version, add migrate[version] and keep all earlier steps; migrations must accept old records that lack new fields.'],
  [/^(render|handler)\|.*of undefined|reading <x>/, 'Guard data that may be missing (optional chaining, defaults): stored data and list items can lack fields.'],
  [/^handler\|.*JSON/, 'Wrap JSON.parse of stored or user input in try/catch.'],
  [/^timeout\|/, 'Loops must always make progress; avoid while-loops in handlers and render.'],
  [/^type\|TS2353\|/, 'Use style properties that exist for that component (text styles only on <Text>).'],
  [/^(compile|not-installed|native-missing)\|/, 'Only import react, react-native and @shapeshift/runtime.'],
  [/^native-subpath\|/, 'Import native modules by their package name, never a subpath.'],
  [/^(render|handler)\|.*non-worklet function/, 'Gesture callbacks and animation worklets run on the UI thread: call setState and other JS functions there with scheduleOnRN from react-native-worklets.'],
];

export function summarize(reports: FeedbackReport[]) {
  interface Group {
    signature: string;
    kind: string;
    template: string;
    count: number;
    resolved: number;
    onDevice: number;
    apis: Map<string, number>;
    byPrompt: Map<string | undefined, number>;
  }
  const groups = new Map<string, Group>();
  for (const r of reports) {
    const g = groups.get(r.signature) ?? {
      signature: r.signature,
      kind: r.kind,
      template: r.template,
      count: 0,
      resolved: 0,
      onDevice: 0,
      apis: new Map(),
      byPrompt: new Map(),
    };
    g.count++;
    if (r.resolved) g.resolved++;
    if (r.source === 'device') g.onDevice++;
    for (const a of r.apis ?? []) g.apis.set(a, (g.apis.get(a) ?? 0) + 1);
    g.byPrompt.set(r.promptVersion, (g.byPrompt.get(r.promptVersion) ?? 0) + 1);
    groups.set(r.signature, g);
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count)
    .map((g) => {
      const rule = KNOWN_RULES.find(([re]) => re.test(g.signature))?.[1] ?? null;
      return {
        signature: g.signature,
        kind: g.kind,
        template: g.template,
        count: g.count,
        fixedByAgent: g.count ? Math.round((100 * g.resolved) / g.count) + '%' : '-',
        reachedPhone: g.onDevice,
        topApis: [...g.apis.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([a]) => a),
        byPromptVersion: Object.fromEntries(g.byPrompt),
        suggestedRule: rule,
        action: rule ? 'check AGENTS.md has this rule' : 'review: no rule yet',
      };
    });
}
