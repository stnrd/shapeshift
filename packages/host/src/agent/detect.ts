// Finds the agents installed on this computer, so `shapeshift` works without --agent.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { HARNESSES, type HarnessName } from './registry.ts';

/** Where a command can be: PATH, and for OpenCode also $OPENCODE_BIN and its own install folder. */
export function binPaths(command: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  const own = command === 'opencode' ? [env.OPENCODE_BIN, join(home, '.opencode/bin/opencode')] : [];
  const onPath = (env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, command));
  return [...own, ...onPath].filter((p): p is string => !!p);
}

/** The first agent that is installed, in the registry's order. */
export function detectAgent(env: NodeJS.ProcessEnv = process.env, home = homedir()): HarnessName | undefined {
  const names = Object.keys(HARNESSES) as HarnessName[];
  return names.find((name) => binPaths(HARNESSES[name].bin, env, home).some((p) => existsSync(p)));
}
