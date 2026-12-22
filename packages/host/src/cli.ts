// shapeshift serve: run the host.
//
//   project (git checkpoints) + compiler + pre-checks + chat bridge -> OpenCode -> LLM
//   + the device link (WebSocket) the Studio app connects to
//
// While it runs, a numbered menu (menu.ts) offers: 1 reset the project, 2 pair a device, 0 quit,
// and /project-* commands to list the projects (apps) and switch between them (projects.ts).
// Each project has its own agent: a switch closes it and starts one in the new project.
// The /project-* commands also run from the phone's chat bar ("/" lists them there).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { bindCommands, NATIVE_MODULES, STUDIO_FINGERPRINT, type CommandName } from '@shapeshift/protocol';
import type { AgentBackend } from './agent/backend.ts';
import { binPaths, detectAgent } from './agent/detect.ts';
import { createBackend, HARNESSES, isHarness } from './agent/registry.ts';
import { createChat, type Chat } from './chat.ts';
import { createHost, type Host } from './host.ts';
import { createMenu, type MenuRun } from './menu.ts';
import { exportCommand } from './export-cli.ts';
import { nativeFilesCommand } from './native-files-cli.ts';
import { findLanIp, phoneAddress } from './network.ts';
import { terminalQr } from './qr.ts';
import { openProjects, prepareProject, type Project } from './projects.ts';

/** Native modules in the Studio binary that plugins may import: name -> version. */
export const NATIVE_MANIFEST: Record<string, string> = { ...NATIVE_MODULES };
export { STUDIO_FINGERPRINT };

const HELP = `Usage: shapeshift [serve] [options]
       shapeshift export --help
       shapeshift native-files --help

  Runs the host (serve is the default command). To use it with your phone: shapeshift --lan

  --lan               let phones on your network connect: listens on 0.0.0.0 and puts this
                      computer's LAN IP in the pairing code (--host and --url override each)
  --home <dir>        where the projects (apps) and pairings are kept  default ~/.shapeshift
                      /project-list, -new, -open and -rename (in the menu) switch between them
  --project <dir>     serve only this project (git repo of plugins), no switching;
                      pairings are kept inside it (one host per user)
  --port <n>          device link port                            default 8787
  --host <addr>       interface to listen on                      default 127.0.0.1
                      (use your Tailscale IP, or 0.0.0.0, to accept remote devices)
  --url <ws-url>      address the phone uses, put in the pairing code
                      default ws://localhost:<port>, or the LAN IP with --lan
  --agent <name>      the coding agent: opencode, claude, codex, pi or vibe
                      default the first one installed, in that order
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
  if (argv[0] === 'export') return exportCommand(argv.slice(1));
  if (argv[0] === 'native-files') return nativeFilesCommand(argv.slice(1));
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
      project: { type: 'string' },
      port: { type: 'string', default: '8787' },
      host: { type: 'string' },
      lan: { type: 'boolean', default: false },
      url: { type: 'string' },
      agent: { type: 'string' },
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

  // ---------- address ----------
  const port = Number(opt.port);
  const lanIp = opt.lan && !opt.url ? await findLanIp() : undefined;
  if (opt.lan && !opt.url && !lanIp) fail("no local network address found; connect to your Wi-Fi or network, or pass the phone's address for this computer with --url ws://<ip>:" + port);
  const publicUrl = opt.url ?? `ws://${lanIp ?? 'localhost'}:${port}`;

  // ---------- project ----------
  // --project: just that one. Otherwise the projects in --home, starting with the active one.
  const projects = opt.project ? null : openProjects(resolve(opt.home));
  const dir = opt.project ? resolve(opt.project) : projects!.active().dir;
  prepareProject(dir, STUDIO_FINGERPRINT, NATIVE_MANIFEST, log);

  // ---------- agent backend ----------
  // --agent-bin and --opencode without --agent are for OpenCode.
  const agent = opt.agent ?? (opt['agent-bin'] || opt.opencode ? 'opencode' : detectAgent());
  if (!agent) return fail(`no coding agent found. Install one of these and start again:\n${Object.values(HARNESSES).map((h) => `  ${h.title}: ${h.install}`).join('\n')}`);
  if (!isHarness(agent)) return fail(`unknown --agent "${agent}"; one of: ${Object.keys(HARNESSES).join(', ')}`);
  const harness = HARNESSES[agent];
  const candidates = [opt['agent-bin'], ...(agent === 'opencode' ? [opt.opencode] : [])];
  const bin = [...candidates, ...binPaths(harness.bin)].find((c): c is string => !!c && existsSync(c));
  if (!bin) return fail(`${harness.bin} not found; install ${harness.title} (${harness.install}) or pass --agent-bin <path>`);
  const modelName = opt.model ?? (agent === 'opencode' && process.env.MISTRAL_API_KEY ? 'mistral/zai-glm-5-3-flash' : undefined);
  if (modelName?.startsWith('mistral/') && agent === 'opencode' && !process.env.MISTRAL_API_KEY) fail('model is mistral/* but MISTRAL_API_KEY is not set');

  // ---------- pre-checks ----------
  let precheck: Parameters<typeof createChat>[0]['precheck'] = null;
  if (!opt['no-precheck']) {
    const { precheckProject, ensureBundle } = await import('./precheck/index.ts');
    const t = Date.now();
    log('preparing pre-check bundle (first time ~10 s)…');
    await ensureBundle();
    log(`pre-checks ready in ${Date.now() - t} ms`);
    precheck = (ws) => precheckProject(ws, { nativeManifest: host.config.nativeManifest ?? {} });
  }

  // ---------- host + chat ----------
  let host: Host;
  try {
    host = await createHost({
      dir,
      ...(projects && { project: projects.active().id, devicesFile: projects.devicesFile }),
      port,
      bind: opt.host ?? (opt.lan ? '0.0.0.0' : '127.0.0.1'),
      publicUrl,
      checkFingerprint: !opt['ignore-fingerprint'],
      log,
    });
  } catch (e) {
    return fail((e as { code?: string }).code === 'EADDRINUSE' ? `port ${port} is already in use (another shapeshift serve running?)` : String((e as Error).message ?? e));
  }
  if ('experimental' in harness) log(`${harness.title} is an experimental harness: it hasn't been tested with a real model yet.`);
  log(`starting ${harness.title} (${bin})…`);
  // The agent and the chat bridge work in one project: a switch replaces both (startAgent).
  let backend: AgentBackend;
  let chat: Chat;
  const harnessName = agent;
  const checks = precheck;
  async function startAgent(projectDir: string) {
    backend = await createBackend(harnessName, { bin, model: modelName, project: projectDir, log });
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
    address:  ${phoneAddress(p.url)}
    code:     ${p.token}
    link:     ${link}
    simulator:  xcrun simctl openurl booted "${link}"
`);
    if (new URL(p.url).hostname === 'localhost') console.log('  A phone can\'t reach this address. To use one on your network, start with: shapeshift --lan\n');
  }

  const banner = () => `
  shapeshift serve
    project:    ${projects ? `${projects.active().name} (${host.dir})` : host.dir}
    agent:      ${harness.title}, ${backend.model ? `${backend.model.providerID}/${backend.model.id}` : 'its default model'}${opt.agent ? '' : ' (choose another with --agent)'}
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

  // ---------- projects ----------
  const day = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : 'never');
  function listProjects(_args: string, reply: (text: string) => void) {
    const list = projects!.list();
    const width = Math.max(...list.map((w) => w.name.length));
    reply(
      '\n  Projects\n' +
        list.map((w, i) => `  ${w.id === host.project ? '*' : ' '} ${String(i + 1).padStart(2)}  ${w.name.padEnd(width)}  opened ${day(w.openedAt)}  ${w.dir}`).join('\n') +
        '\n  /project-open <number> switches; /project-new <name> makes a new one.\n',
    );
  }

  // Serve another project: the phone gets its plugins, checkpoints and data; the agent restarts in it.
  let switching = false;
  // `reply`: the outcome, for whoever asked (the terminal or the phone); the steps go to the log.
  async function openProject(w: Project, reply: (text: string) => void) {
    if (w.id === host.project) return reply(`already in "${w.name}"`);
    if (switching) return reply('already switching, wait a moment');
    if (host.busy) return reply('the agent is working; wait for the turn to end (or stop it on the phone) and try again');
    switching = true;
    const old = backend;
    try {
      prepareProject(w.dir, STUDIO_FINGERPRINT, NATIVE_MANIFEST, log);
      chat.detach();
      host.switchProject({ dir: w.dir, project: w.id });
      projects!.activate(w.id);
      host.broadcast({ t: 'chat', type: 'status', phase: 'project', text: w.name });
      reply(`switched to "${w.name}" (${w.dir})`);
    } catch (e) {
      chat.attach(); // still in the old project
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

  /** "<ref> <name…>" (rename): a project (number, id or a name without spaces) and the rest. */
  const withProject = (args: string, reply: (text: string) => void, run: (w: Project, rest: string) => void) => {
    const [ref = '', ...rest] = args.split(/\s+/);
    if (!ref) return reply('which project? Give its number from /project-list');
    try {
      run(projects!.find(ref), rest.join(' '));
    } catch (e) {
      reply((e as Error).message);
    }
  };
  // The commands typed in the terminal (the list is COMMANDS in @shapeshift/protocol, shared with
  // the phone), with the number the menu shows for some.
  const projectRuns: Partial<Record<CommandName, MenuRun>> = projects
    ? {
        'project-list': listProjects,
        'project-new': (args, reply) => {
          try {
            void openProject(projects.create(args), reply);
          } catch (e) {
            reply((e as Error).message);
          }
        },
        'project-open': (args, reply) => {
          if (!args) return reply('which project? Give its number from /project-list');
          try {
            void openProject(projects.find(args), reply); // the whole line: names may have spaces
          } catch (e) {
            reply((e as Error).message);
          }
        },
        'project-rename': (args, reply) =>
          withProject(args, reply, (w, name) => {
            const old = w.name;
            projects.rename(w.id, name);
            reply(`renamed "${old}" to "${w.name}"`);
          }),
      }
    : {};
  const menu = createMenu(
    bindCommands<MenuRun>({
      reset() {
        try {
          const r = chat.reset();
          if (r) log(`project reset (commit ${r.commit.slice(0, 8)}); undo on the phone brings it back`);
        } catch (e) {
          log('reset failed: ' + (e as Error).message);
        }
      },
      clear: () => {
        if (chat.clear()) log('chat cleared; the next message starts a new conversation');
      },
      pair: () => void showScreen(),
      ...projectRuns,
      quit: () => void shutdown(),
    }),
    { reset: '1', pair: '2', 'project-list': '3', quit: '0' },
    console.log,
    log,
  );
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
