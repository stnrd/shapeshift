// The agent harnesses Shapeshift can drive, by name (`shapeshift --agent <name>`). Each entry says
// how to find it and how models are named for it; the adapter does the rest (./backend.ts).
//
// Models are `provider/id`. OpenCode, pi and Vibe take any provider they support (so DeepSeek,
// Mistral, OpenRouter, ... run through them: `--agent pi --model deepseek/deepseek-chat`); Claude
// Code and Codex take their own models, with or without the provider part.
import { join } from 'node:path';
import type { AgentBackend, AgentModel, BackendOptions } from './backend.ts';

export interface Harness {
  title: string;
  /** How it's installed, for the error when it isn't. */
  install: string;
  /** The binary to look for on PATH. The user installs it; Shapeshift never brings its own. */
  bin: string;
  /** The provider of a model given without one. */
  provider: string;
  /** Default model; undefined: the harness's own default. */
  model?: string;
  /** Only tested against a stand-in, not with the real harness and a model. */
  experimental?: boolean;
  create(o: BackendOptions): Promise<AgentBackend>;
}

/** In the order they are tried when there is no --agent (./detect.ts). */
export const HARNESSES = {
  opencode: {
    title: 'OpenCode',
    install: 'https://opencode.ai (curl -fsSL https://opencode.ai/install | bash)',
    bin: 'opencode',
    provider: 'opencode',
    model: 'opencode/glm-5.3-flash-free',
    create: async (o) => (await import('./opencode.ts')).createOpenCodeBackend(o),
  },
  claude: {
    title: 'Claude Code',
    install: 'curl -fsSL https://claude.ai/install.sh | bash, and log in with `claude`',
    bin: 'claude',
    provider: 'anthropic',
    create: async (o) => (await import('./claude.ts')).createClaudeBackend(o),
  },
  codex: {
    title: 'Codex',
    experimental: true,
    install: 'npm install -g @openai/codex, and log in with `codex login`',
    bin: 'codex',
    provider: 'openai',
    create: async (o) => (await import('./codex.ts')).createCodexBackend(o),
  },
  pi: {
    title: 'pi',
    experimental: true,
    install: 'npm install -g @mariozechner/pi-coding-agent',
    bin: 'pi',
    provider: 'anthropic',
    create: async (o) => (await import('./pi.ts')).createPiBackend(o),
  },
  vibe: {
    title: 'Vibe',
    experimental: true,
    install: 'curl -LsSf https://mistral.ai/vibe/install.sh | bash, and sign in with `vibe`',
    bin: 'vibe',
    provider: 'mistral',
    create: async (o) => (await import('./vibe.ts')).createVibeBackend(o),
  },
} satisfies Record<string, Harness>;

export type HarnessName = keyof typeof HARNESSES;

export const isHarness = (name: string): name is HarnessName => Object.hasOwn(HARNESSES, name);

/** `provider/id`, or just `id` for the harness's default provider. */
export function parseModel(harness: HarnessName, name: string | undefined): AgentModel | undefined {
  const h: Harness = HARNESSES[harness];
  const full = name ?? h.model;
  if (!full) return undefined;
  const i = full.indexOf('/');
  return i < 0 ? { providerID: h.provider, id: full } : { providerID: full.slice(0, i), id: full.slice(i + 1) };
}

export interface CreateBackendOptions extends Omit<BackendOptions, 'stateDir' | 'model'> {
  model?: string | undefined;
}

/** Start the named harness for a project. Its state goes in <project>/.shapeshift/agents/<name>. */
export function createBackend(name: HarnessName, o: CreateBackendOptions): Promise<AgentBackend> {
  return HARNESSES[name].create({ ...o, model: parseModel(name, o.model), stateDir: join(o.project, '.shapeshift', 'agents', name) });
}
