// shapeshift serve: run the host.
//
//   workspace (git checkpoints) + compiler + pre-checks + chat bridge -> OpenCode -> LLM
//   + the device link (WebSocket) the Studio app connects to
//
// While it runs, a numbered menu (menu.ts) offers: 1 reset the workspace, 2 pair a device, 0 quit,
// and /workspace-* commands to list the workspaces (apps) and switch between them (workspaces.ts).
// Each workspace has its own agent: a switch closes it and starts one in the new workspace.
// The /workspace-* commands also run from the phone's chat bar ("/" lists them there).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { NATIVE_MODULES, STUDIO_FINGERPRINT } from '@shapeshift/protocol';
import type { AgentBackend } from './agent/backend.ts';
import { createBackend, HARNESSES, isHarness } from './agent/registry.ts';
import { createChat, type Chat } from './chat.ts';
import { createHost, type Host } from './host.ts';
import { createMenu, type MenuItem } from './menu.ts';
import { terminalQr } from './qr.ts';
import { openWorkspaces, prepareWorkspace, type Workspace } from './workspaces.ts';

/** Native modules in the Studio binary that plugins may import: name -> version. */
export const NATIVE_MANIFEST: Record<string, string> = { ...NATIVE_MODULES };
export { STUDIO_FINGERPRINT };

const HELP = `Usage: shapeshift [serve] [options]

  Runs the host (serve is the default command).

  --home <dir>        where the workspaces (apps) and pairings are kept  default ~/.shapeshift
                      /workspace-list, -new, -open and -rename (in the menu) switch between them
  --workspace <dir>   serve only this workspace (git repo of plugins), no switching;
                      pairings are kept inside it (one host per user, see docs/prototype-to-poc.md)
  --port <n>          device link port                            default 8787
  --host <addr>       interface to listen on                      default 127.0.0.1
                      (use your Tailscale IP, or 0.0.0.0, to accept remote devices)
  --url <ws-url>      address the phone uses, put in the pairing code
                      default ws://localhost:<port>
  --agent <name>      the coding agent: opencode, claude, codex or pi  default opencode
  --model <p/id>      its model, provider/id (or just id for the agent's own provider)
                      opencode default: mistral/zai-glm-5-3-flash if MISTRAL_API_KEY is set,
                      otherwise opencode/glm-5.3-flash-free; others: the agent's default
                      e.g. --agent pi --model deepseek/deepseek-chat
  --agent-bin <path>  the agent's binary (default: found on PATH; opencode also
                      $OPENCODE_BIN, ~/.opencode/bin/opencode). --opencode <path> still works
  --no-precheck       push without the type check + test render
  --ignore-fingerprint  accept a phone with a different Studio build (logs it; for development)
  --no-qr             don't print the pairing QR code (also off when output isn't a terminal)
  --max-fixes <n>     automatic fix rounds per turn                default 2
  --verbose           log streamed agent text
`;

export async function main(argv: string[]) {
  // `serve` is the default: `shapeshift`, `shapeshift --port 9000` and `shapeshift serve ...` all serve.
  const args = argv[0] === 'serve' ? argv.slice(1) : argv;
  const unknown = args[0] !== undefined && !args[0].startsWith('-');
  if (unknown || args.includes('-h') || args.includes('--help')) {
    if (unknown) console.error(`shapeshift: unknown command "${args[0]}"\n`);
    console.log(HELP);
    process.exit(unknown ? 1 : 0);
  }
  const { values: opt } = parseArgs({
    args,
    options: {
      home: { type: 'string', default: join(homedir(), '.shapeshift') },
      workspace: { type: 'string' },
      port: { type: 'string', default: '8787' },
      host: { type: 'string', default: '127.0.0.1' },
      url: { type: 'string' },
      agent: { type: 'string', default: 'opencode' },
      model: { type: 'string' },
      'agent-bin': { type: 'string' },
      opencode: { type: 'string' },
      'no-precheck': { type: 'boolean', default: false },
      'ignore-fingerprint': { type: 'boolean', default: false },
      'no-qr': { type: 'boolean', default: false },
      'max-fixes': { type: 'string', default: '2' },
      verbose: { type: 'boolean', default: false },
    },
  });

  const ts = () => new Date().toTimeString().slice(0, 8);
  const log = (...a: unknown[]) => console.log(`[${ts()}]`, ...a);
  const fail = (msg: string): never => {
    console.error('shapeshift: ' + msg);
    process.exit(1);
  };

  // ---------- workspace ----------
  // --workspace: just that one. Otherwise the workspaces in --home, starting with the active one.
  const workspaces = opt.workspace ? null : openWorkspaces(resolve(opt.home));
  const dir = opt.workspace ? resolve(opt.workspace) : workspaces!.active().dir;
  prepareWorkspace(dir, STUDIO_FINGERPRINT, NATIVE_MANIFEST, log);

  // ---------- agent backend ----------
  const agent = opt.agent;
  if (!isHarness(agent)) return fail(`unknown --agent "${agent}"; one of: ${Object.keys(HARNESSES).join(', ')}`);
  const harness = HARNESSES[agent];
  const onPath = (name: string) => (process.env.PATH ?? '').split(delimiter).map((p) => join(p, name));
  const candidates = [opt['agent-bin'], ...(agent === 'opencode' ? [opt.opencode, process.env.OPENCODE_BIN, join(homedir(), '.opencode/bin/opencode')] : [])];
  const bin = [...candidates, ...(harness.bin ? onPath(harness.bin) : [])].find((c): c is string => !!c && existsSync(c));
  if (harness.bin && !bin) fail(`${harness.bin} not found; install ${harness.title} (${harness.install}) or pass --agent-bin <path>`);
  const modelName = opt.model ?? (agent === 'opencode' && process.env.MISTRAL_API_KEY ? 'mistral/zai-glm-5-3-flash' : undefined);
  if (modelName?.startsWith('mistral/') && agent === 'opencode' && !process.env.MISTRAL_API_KEY) fail('model is mistral/* but MISTRAL_API_KEY is not set');

  // ---------- pre-checks ----------
  let precheck: Parameters<typeof createChat>[0]['precheck'] = null;
  if (!opt['no-precheck']) {
    const { precheckWorkspace, ensureBundle } = await import('./precheck/index.ts');
    const t = Date.now();
    log('preparing pre-check bundle (first time ~10 s)…');
    await ensureBundle();
    log(`pre-checks ready in ${Date.now() - t} ms`);
    precheck = (ws) => precheckWorkspace(ws, { nativeManifest: host.project.nativeManifest ?? {} });
  }

  // ---------- host + chat ----------
  const port = Number(opt.port);
  const publicUrl = opt.url ?? `ws://localhost:${port}`;
  let host: Host;
  try {
    host = await createHost({
      dir,
      ...(workspaces && { workspace: workspaces.active().id, devicesFile: workspaces.devicesFile }),
      port,
      bind: opt.host,
      publicUrl,
      checkFingerprint: !opt['ignore-fingerprint'],
      log,
    });
  } catch (e) {
    return fail((e as { code?: string }).code === 'EADDRINUSE' ? `port ${port} is already in use (another shapeshift serve running?)` : String((e as Error).message ?? e));
  }
  if ('experimental' in harness) log(`${harness.title} is an experimental harness: it hasn't been tested with a real model yet.`);
  log(`starting ${harness.title}${bin ? ` (${bin})` : ''}…`);
  // The agent and the chat bridge work in one workspace: a switch replaces both (startAgent).
  let backend: AgentBackend;
  let chat: Chat;
  const harnessName = agent;
  const checks = precheck;
  async function startAgent(workspaceDir: string) {
    backend = await createBackend(harnessName, { bin, model: modelName, workspace: workspaceDir, log });
    const c = createChat({ host, backend, precheck: checks, maxFixes: Number(opt['max-fixes']), log });
    chat = c;
    c.attach();
    c.on((ev) => {
      switch (ev.type) {
        case 'user':
          log(`turn ${ev.turn} ← "${ev.text}"`);
          break;
        case 'text':
          if (opt.verbose) process.stdout.write(String(ev.delta));
          break;
        case 'tool':
          log(`   agent: ${ev.name}${ev.path ? ' ' + String(ev.path).replace(host.dir + '/', '') : ''}`);
          break;
        case 'status':
          log(`   ${ev.text}${ev.detail ? ' ' + ev.detail.slice(0, 400) : ''}`);
          break;
        case 'turn-end': {
          const reply = c.transcript
            .filter((e) => e.type === 'text' && e.turn === ev.turn)
            .map((e) => e.delta)
            .join('')
            .trim();
          if (reply) log(`   reply: ${reply.slice(0, 300)}`);
          log(
            `turn ${ev.turn} ${ev.outcome} in ${ev.ms} ms, fixes ${ev.fixes}` +
              (ev.held?.length ? `, held back: ${ev.held.join(', ')}` : '') +
              (Object.keys(ev.errors ?? {}).length ? `, errors in: ${Object.keys(ev.errors!).join(', ')}` : '') +
              `, commit ${String(ev.commit).slice(0, 8)}`,
          );
          break;
        }
        case 'rolled-back':
          log(`rolled back to ${String(ev.to).slice(0, 8)} (new commit ${String(ev.commit).slice(0, 8)})`);
          break;
        case 'error':
          log(`   error: ${ev.message}`);
          break;
      }
    });
  }
  try {
    await startAgent(dir);
  } catch (e) {
    return fail(`${harness.title} didn't start: ${(e as Error).message ?? e}\n  install: ${harness.install}`);
  }

  // Bytes per change: code sent to devices between two turns.
  let bytesSinceTurn = 0;
  host.on((e) => {
    if (e.t === 'code-sent') {
      bytesSinceTurn += e.bytes;
      log(`   → ${e.deviceId}: code ${e.hash} (${(e.bytes / 1024).toFixed(1)} KB)`);
    } else if (e.t === 'event' && ['render-error', 'load-failed', 'code-rejected', 'data-migration-failed', 'rolled-back', 'nav-error'].includes(e.type)) {
      log(`   device ${e.deviceId}: ${e.type}${e.name ? ' ' + e.name : ''}${e.error ? ': ' + e.error : ''}`);
    } else if (e.t === 'applied') {
      const changed = Object.entries(e.results ?? {}).filter(([, r]) => !r.unchanged);
      if (changed.length) {
        log(`   device ${e.deviceId} applied: ${changed.map(([n, r]) => `${n}${r.ok ? '' : ' FAILED'}`).join(', ')}; code sent this change: ${bytesSinceTurn} bytes`);
      }
      bytesSinceTurn = 0;
    }
  });

  const showQr = !opt['no-qr'] && process.stdout.isTTY;
  async function printPairing() {
    const p = host.pairing();
    const link = `shapeshift://pair?url=${encodeURIComponent(p.url)}&token=${p.token}`;
    if (showQr) {
      try {
        const qr = await terminalQr(link);
        console.log('\n' + qr.replace(/^/gm, '  '));
      } catch (e) {
        log('could not draw the QR code: ' + (e as Error).message);
      }
    }
    console.log(`
  Pairing (one-time code)
    url:    ${p.url}
    token:  ${p.token}
    link:   ${link}
    simulator:  xcrun simctl openurl booted "${link}"
`);
  }

  const banner = () => `
  shapeshift serve
    workspace:  ${workspaces ? `${workspaces.active().name} (${host.dir})` : host.dir}
    agent:      ${harness.title}, ${backend.model ? `${backend.model.providerID}/${backend.model.id}` : 'its default model'}
    pre-checks: ${precheck ? 'on (type check + test render)' : 'off'}`;

  /** Clear the terminal and show the banner, a fresh pairing code and the menu. */
  async function showScreen() {
    if (process.stdout.isTTY) console.clear();
    console.log(banner());
    await printPairing();
    console.log(menu.render());
  }

  // ---------- stdin commands + shutdown ----------
  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    log('stopping…');
    await Promise.allSettled([host.close(), backend.close?.()]);
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // ---------- workspaces ----------
  const day = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : 'never');
  function listWorkspaces(_args: string, reply: (text: string) => void) {
    const list = workspaces!.list();
    const width = Math.max(...list.map((w) => w.name.length));
    reply(
      '\n  Workspaces\n' +
        list.map((w, i) => `  ${w.id === host.workspace ? '*' : ' '} ${String(i + 1).padStart(2)}  ${w.name.padEnd(width)}  opened ${day(w.openedAt)}  ${w.dir}`).join('\n') +
        '\n  /workspace-open <number> switches; /workspace-new <name> makes a new one.\n',
    );
  }

  // Serve another workspace: the phone gets its plugins, checkpoints and data; the agent restarts in it.
  let switching = false;
  // `reply`: the outcome, for whoever asked (the terminal or the phone); the steps go to the log.
  async function openWorkspace(w: Workspace, reply: (text: string) => void) {
    if (w.id === host.workspace) return reply(`already in "${w.name}"`);
    if (switching) return reply('already switching, wait a moment');
    if (host.busy) return reply('the agent is working; wait for the turn to end (or stop it on the phone) and try again');
    switching = true;
    const old = backend;
    try {
      prepareWorkspace(w.dir, STUDIO_FINGERPRINT, NATIVE_MANIFEST, log);
      chat.detach();
      host.switchWorkspace({ dir: w.dir, workspace: w.id });
      workspaces!.activate(w.id);
      host.broadcast({ t: 'chat', type: 'status', phase: 'workspace', text: w.name });
      reply(`switched to "${w.name}" (${w.dir})`);
    } catch (e) {
      chat.attach(); // still in the old workspace
      switching = false;
      return reply('switch failed: ' + (e as Error).message);
    }
    try {
      await old.close?.();
      log(`starting ${harness.title} in "${w.name}"…`);
      await startAgent(w.dir);
    } catch (e) {
      reply(`${harness.title} didn't start: ${(e as Error).message ?? e}; the phone's messages go nowhere until it does (restart shapeshift)`);
    } finally {
      switching = false;
    }
  }

  /** "<ref> <name…>" (rename): a workspace (number, id or a name without spaces) and the rest. */
  const withWorkspace = (args: string, reply: (text: string) => void, run: (w: Workspace, rest: string) => void) => {
    const [ref = '', ...rest] = args.split(/\s+/);
    if (!ref) return reply('which workspace? Give its number from /workspace-list');
    try {
      run(workspaces!.find(ref), rest.join(' '));
    } catch (e) {
      reply((e as Error).message);
    }
  };
  const workspaceItems: MenuItem[] = workspaces
    ? [
        { key: '3', name: 'workspace-list', label: 'list the workspaces (one app each)', phone: true, run: listWorkspaces },
        {
          name: 'workspace-new',
          args: '<name>',
          label: 'make a new, empty workspace and switch to it',
          phone: true,
          run: (args, reply) => {
            try {
              void openWorkspace(workspaces.create(args), reply);
            } catch (e) {
              reply((e as Error).message);
            }
          },
        },
        {
          name: 'workspace-open',
          args: '<number|name>',
          label: 'switch to a workspace; the phone switches with it',
          phone: true,
          run: (args, reply) => {
            if (!args) return reply('which workspace? Give its number from /workspace-list');
            try {
              void openWorkspace(workspaces.find(args), reply); // the whole line: names may have spaces
            } catch (e) {
              reply((e as Error).message);
            }
          },
        },
        {
          name: 'workspace-rename',
          args: '<number> <name>',
          label: 'rename a workspace',
          phone: true,
          run: (args, reply) =>
            withWorkspace(args, reply, (w, name) => {
              const old = w.name;
              workspaces.rename(w.id, name);
              reply(`renamed "${old}" to "${w.name}"`);
            }),
        },
      ]
    : [];

  const menu = createMenu([
    {
      key: '1',
      name: 'reset',
      label: 'reset workspace (remove all plugins, start from scratch)',
      confirm: 'Reset the workspace? All plugins are removed; undo on the phone brings them back. [y/N]',
      run() {
        try {
          const r = chat.reset();
          if (r) log(`workspace reset (commit ${r.commit.slice(0, 8)}); undo on the phone brings it back`);
        } catch (e) {
          log('reset failed: ' + (e as Error).message);
        }
      },
    },
    { key: '2', name: 'pair', label: 'pair a device (new one-time code)', run: () => void showScreen() },
    ...workspaceItems,
    { key: '0', name: 'quit', label: 'quit', run: () => void shutdown() },
  ], console.log, log);
  // The phone lists the same commands when "/" is typed in its chat bar; what they print goes to
  // the terminal too.
  host.commands = menu.phone();
  host.onCommand = (deviceId, name, args, reply) => {
    log(`device ${deviceId}: /${name}${args ? ' ' + args : ''}`);
    menu.run(name, args, (text) => {
      log(text);
      reply(text);
    });
  };
  await showScreen();

  if (process.stdin.isTTY || !process.stdin.readableEnded) {
    const rl = createInterface({ input: process.stdin });
    rl.on('line', menu.handle);
  }
}
