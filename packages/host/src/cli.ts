// shapeshift serve: run the host (startHost() in serve.ts) from a terminal: its options, the pairing
// QR code, the log lines and a menu.
//
// While it runs, a numbered menu (menu.ts) offers: 1 reset the project, 2 pair a device, 0 quit,
// and /project-* commands to list the projects (apps) and switch between them (projects.ts).
// The /project-* commands also run from the phone's chat bar ("/" lists them there).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { bindCommands, isStudioPlugin, type CommandName } from '@shapeshift/protocol';
import { buildCommand } from './build-cli.ts';
import type { ChatEmit } from './chat.ts';
import { HostError } from './errors.ts';
import { exportCommand } from './export-cli.ts';
import type { HostEvent } from './host.ts';
import { createMenu, type MenuRun } from './menu.ts';
import { nativeFilesCommand } from './native-files-cli.ts';
import { findLanIp } from './network.ts';
import type { Project } from './projects.ts';
import { terminalQr } from './qr.ts';
import { pairLink, startHost, type RunningHost } from './serve.ts';

const HELP = `Usage: shapeshift [serve] [options]
       shapeshift build --help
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
  if (argv[0] === 'build') return buildCommand(argv.slice(1));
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

  // --opencode is the older way to say --agent-bin for OpenCode; both without --agent are for it.
  const agent = opt.agent ?? (opt['agent-bin'] || opt.opencode ? 'opencode' : undefined);
  const bins = [opt['agent-bin'], ...(agent === 'opencode' ? [opt.opencode] : [])];
  let running: RunningHost;
  try {
    running = await startHost({
      home: opt.home,
      project: opt.project,
      port,
      bind: opt.host ?? (opt.lan ? '0.0.0.0' : '127.0.0.1'),
      publicUrl,
      agent,
      agentBin: bins.find((b) => b && existsSync(b)),
      model: opt.model,
      precheck: !opt['no-precheck'],
      maxFixes: Number(opt['max-fixes']),
      checkFingerprint: !opt['ignore-fingerprint'],
      log,
    });
  } catch (e) {
    return fail(String((e as Error).message ?? e));
  }
  const logChat = chatLogger(log, () => running.dir, opt.verbose);
  const logDevice = deviceLogger(log);
  running.on((e) => {
    if (e.type === 'chat') logChat(e.event);
    else if (e.type === 'device') logDevice(e.event);
  });

  const showQr = !opt['no-qr'] && process.stdout.isTTY;
  async function printPairing() {
    const p = running.pairing();
    const link = pairLink(p);
    if (showQr) {
      try {
        const qr = await terminalQr(link);
        console.log('\n' + qr.replace(/^/gm, '  '));
      } catch (e) {
        log('could not draw the QR code: ' + (e as Error).message);
      }
    }
    console.log(`
  Pairing (works once, for 5 minutes; 2 in the menu gives a new code)
    url:    ${p.url}
    token:  ${p.token}
    link:   ${link}
    simulator:  xcrun simctl openurl booted "${link}"
`);
    if (new URL(p.url).hostname === 'localhost') console.log('  A phone can\'t reach this address. To use one on your network, start with: shapeshift --lan\n');
  }

  const activeProject = () => running.projects().find((p) => p.id === running.status().active)!;
  const banner = () => `
  shapeshift serve
    project:    ${opt.project ? running.dir : `${activeProject().name} (${running.dir})`}
    agent:      ${running.agent.title}, ${running.agent.model ? `${running.agent.model.providerID}/${running.agent.model.id}` : 'its default model'}${opt.agent ? '' : ' (choose another with --agent)'}
    pre-checks: ${opt['no-precheck'] ? 'off' : 'on (type check + test render)'}`;

  /** Clear the terminal and show the banner, a fresh pairing code and the menu. */
  async function showScreen() {
    if (process.stdout.isTTY) console.clear();
    console.log(banner());
    await printPairing();
    console.log(menu.render());
  }

  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    log('stopping…');
    await running.close();
    process.exit(0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const menu = createMenu(
    bindCommands<MenuRun>({
      reset: (_args, reply) =>
        attempt(reply, () => {
          log(`project reset (commit ${running.reset().commit.slice(0, 8)}); undo on the phone brings it back`);
        }),
      clear: (_args, reply) =>
        attempt(reply, () => {
          running.clearChat();
          log('chat cleared; the next message starts a new conversation');
        }),
      pair: () => void showScreen(),
      'studio-restore': (_args, reply) =>
        attempt(reply, async () => {
          const { commit } = await running.restoreStudio();
          log(`the Studio is back from the seed (commit ${commit.slice(0, 8)}); undo on the phone brings your version back`);
        }),
      ...(!opt.project && projectCommands(running)),
      quit: () => void shutdown(),
    }),
    { reset: '1', pair: '2', 'project-list': '3', quit: '0' },
    console.log,
    log,
  );
  // The phone lists the same commands when "/" is typed in its chat bar; what they print goes to
  // the terminal too.
  running.phoneCommands(menu.phone(), (deviceId, name, args, reply) => {
    log(`device ${deviceId}: /${name}${args ? ' ' + args : ''}`);
    menu.run(name, args, (text) => {
      log(text);
      reply(text);
    });
  });
  await showScreen();

  if (process.stdin.isTTY || !process.stdin.readableEnded) {
    const rl = createInterface({ input: process.stdin });
    rl.on('line', menu.handle);
  }
}

type Log = (...a: unknown[]) => void;
type Reply = (text: string) => void;

/** Run something the host may refuse; the reason goes to whoever asked (the terminal or the phone). */
function attempt(reply: Reply, run: () => void | Promise<void>) {
  const refused = (e: unknown) => reply(e instanceof HostError ? e.message : 'failed: ' + ((e as Error).message ?? e));
  try {
    void Promise.resolve(run()).catch(refused);
  } catch (e) {
    refused(e);
  }
}

/** The /project-* commands (the list is COMMANDS in @shapeshift/protocol, shared with the phone). */
function projectCommands(running: RunningHost): Partial<Record<CommandName, MenuRun>> {
  const day = (ms: number) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : 'never');
  const open = async (p: Project, reply: Reply) => {
    if (p.id === running.status().active) return reply(`already in "${p.name}"`);
    await running.openProject(p.id, () => reply(`switched to "${p.name}" (${p.dir})`));
  };
  return {
    'project-list': (_args, reply) => {
      const list = running.projects();
      const width = Math.max(...list.map((p) => p.name.length));
      reply(
        '\n  Projects\n' +
          list.map((p, i) => `  ${p.id === running.status().active ? '*' : ' '} ${String(i + 1).padStart(2)}  ${p.name.padEnd(width)}  opened ${day(p.openedAt)}  ${p.dir}`).join('\n') +
          '\n  /project-open <number> switches; /project-new <name> makes a new one.\n',
      );
    },
    'project-new': (args, reply) =>
      attempt(reply, async () => {
        await running.createProject(args, (p) => reply(`switched to "${p.name}" (${p.dir})`));
      }),
    'project-open': (args, reply) => {
      if (!args) return reply('which project? Give its number from /project-list');
      attempt(reply, () => open(running.findProject(args), reply)); // the whole line: names may have spaces
    },
    'project-rename': (args, reply) => {
      const [ref = '', ...name] = args.split(/\s+/);
      if (!ref) return reply('which project? Give its number from /project-list');
      attempt(reply, () => {
        const p = running.findProject(ref);
        const old = p.name;
        reply(`renamed "${old}" to "${running.renameProject(p.id, name.join(' ')).name}"`);
      });
    },
    'project-delete': (args, reply) => {
      if (!args) return reply('which project? Give its number from /project-list');
      attempt(reply, async () => {
        const p = running.findProject(args);
        await running.deleteProject(p.id, (next) => reply(`switched to "${next.name}" (${next.dir})`));
        reply(`deleted "${p.name}"`);
      });
    },
  };
}

/** The chat as log lines. `verbose`: also the agent's text as it streams. */
function chatLogger(log: Log, dir: () => string, verbose: boolean) {
  let said = '';
  return (ev: ChatEmit) => {
    switch (ev.type) {
      case 'user':
        said = '';
        log(`turn ${ev.turn} ← "${ev.text}"`);
        break;
      case 'text':
        said += ev.delta ?? '';
        if (verbose) process.stdout.write(String(ev.delta));
        break;
      case 'tool':
        log(`   agent: ${ev.name}${ev.path ? ' ' + String(ev.path).replace(dir() + '/', '') : ''}`);
        break;
      case 'status':
        log(`   ${ev.text}${ev.detail ? ' ' + ev.detail.slice(0, 400) : ''}`);
        break;
      case 'turn-end':
        if (said.trim()) log(`   reply: ${said.trim().slice(0, 300)}`);
        log(
          `turn ${ev.turn} ${ev.outcome} in ${ev.ms} ms, fixes ${ev.fixes}` +
            (ev.held?.length ? `, held back: ${ev.held.join(', ')}` : '') +
            (Object.keys(ev.errors ?? {}).length ? `, errors in: ${Object.keys(ev.errors!).join(', ')}` : '') +
            `, commit ${String(ev.commit).slice(0, 8)}`,
        );
        break;
      case 'rolled-back':
        log(`rolled back to ${String(ev.to).slice(0, 8)} (new commit ${String(ev.commit).slice(0, 8)})`);
        break;
      case 'error':
        log(`   error: ${ev.message}`);
        break;
    }
  };
}

/** What phones report as log lines, with the bytes of code sent per change. */
function deviceLogger(log: Log) {
  let bytes = 0;
  return (e: HostEvent) => {
    if (e.t === 'code-sent') {
      bytes += e.bytes;
      log(`   → ${e.deviceId}: code ${e.hash} (${(e.bytes / 1024).toFixed(1)} KB)`);
    } else if (e.t === 'event' && ['render-error', 'load-failed', 'code-rejected', 'data-migration-failed', 'rolled-back', 'nav-error'].includes(e.type)) {
      log(`   device ${e.deviceId}: ${e.type}${e.name ? ' ' + e.name : ''}${e.error ? ': ' + e.error : ''}`);
    } else if (e.t === 'applied') {
      // The Studio's own plugin is not the app's code: it changes when the Studio does, not with a turn.
      const changed = Object.entries(e.results ?? {}).filter(([n, r]) => !r.unchanged && !isStudioPlugin(n));
      if (changed.length) {
        log(`   device ${e.deviceId} applied: ${changed.map(([n, r]) => `${n}${r.ok ? '' : ' FAILED'}`).join(', ')}; code sent this change: ${bytes} bytes`);
      }
      bytes = 0;
    }
  };
}
