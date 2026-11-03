// shapeshift serve: run the host.
//
//   workspace (git checkpoints) + compiler + pre-checks + chat bridge -> OpenCode -> LLM
//   + the device link (WebSocket) the Studio app connects to
//
// While it runs, type `pair` for a new pairing code, `status` for connected devices and stats,
// `say <message>` to start a turn from the terminal (as if typed in the app), `undo` to roll back
// the last turn, `reset` to remove all plugins and start a new agent session, `quit` to stop.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import type { AgentBackend } from './agent/backend.ts';
import { createOpenCodeBackend } from './agent/opencode.ts';
import { createChat } from './chat.ts';
import { createHost, type Host, type Project } from './host.ts';

/** What the Studio app reports in `hello`; must match apps/studio/src/platform/fingerprint.ts. */
export const STUDIO_FINGERPRINT = { runtime: 'studio-0.1', rn: '0.88.1', hermes: '260318099.0.5', native: '' };

const HELP = `Usage: shapeshift serve [options]

  --workspace <dir>   project workspace (git repo of plugins)   default ~/.shapeshift/default
  --port <n>          device link port                            default 8787
  --host <addr>       interface to listen on                      default 127.0.0.1
                      (use your Tailscale IP, or 0.0.0.0, to accept remote devices)
  --url <ws-url>      address the phone uses, put in the pairing code
                      default ws://localhost:<port>
  --model <p/id>      agent model, e.g. mistral/zai-glm-5-3-flash
                      default: mistral/zai-glm-5-3-flash if MISTRAL_API_KEY is set,
                      otherwise opencode/glm-5.3-flash-free
  --opencode <path>   opencode binary (default: $OPENCODE_BIN, ~/.opencode/bin/opencode, PATH)
  --no-precheck       push without the type check + test render
  --max-fixes <n>     automatic fix rounds per turn                default 2
  --verbose           log streamed agent text
`;

export async function main(argv: string[]) {
  if (argv[0] !== 'serve' || argv.includes('-h') || argv.includes('--help')) {
    console.log(HELP);
    process.exit(argv[0] === 'serve' || !argv.length ? 0 : 1);
  }
  const { values: opt } = parseArgs({
    args: argv.slice(1),
    options: {
      workspace: { type: 'string', default: join(homedir(), '.shapeshift', 'default') },
      port: { type: 'string', default: '8787' },
      host: { type: 'string', default: '127.0.0.1' },
      url: { type: 'string' },
      model: { type: 'string' },
      opencode: { type: 'string' },
      'no-precheck': { type: 'boolean', default: false },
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
  const dir = resolve(opt.workspace);
  mkdirSync(join(dir, 'plugins'), { recursive: true });
  const projectFile = join(dir, 'shapeshift.json');
  if (!existsSync(projectFile)) {
    writeFileSync(projectFile, JSON.stringify({ name: 'studio-app', fingerprint: STUDIO_FINGERPRINT, nativeManifest: {} }, null, 2) + '\n');
    log(`created workspace ${dir}`);
  }
  const project = JSON.parse(readFileSync(projectFile, 'utf8')) as Project;

  // ---------- agent backend ----------
  const findOpenCode = () =>
    [opt.opencode, process.env.OPENCODE_BIN, join(homedir(), '.opencode/bin/opencode'), ...(process.env.PATH ?? '').split(delimiter).map((p) => join(p, 'opencode'))].find(
      (c): c is string => !!c && existsSync(c),
    );
  const bin = findOpenCode() ?? fail('opencode not found; install it or pass --opencode <path>');
  const modelName = opt.model ?? (process.env.MISTRAL_API_KEY ? 'mistral/zai-glm-5-3-flash' : 'opencode/glm-5.3-flash-free');
  const [providerID = '', ...rest] = modelName.split('/');
  if (!rest.length) fail(`--model must look like provider/id, got "${modelName}"`);
  if (providerID === 'mistral' && !process.env.MISTRAL_API_KEY) fail('model is mistral/* but MISTRAL_API_KEY is not set');
  const model = { providerID, id: rest.join('/') };

  // ---------- pre-checks ----------
  let precheck: Parameters<typeof createChat>[0]['precheck'] = null;
  if (!opt['no-precheck']) {
    const { precheckWorkspace, ensureBundle } = await import('./precheck/index.ts');
    const t = Date.now();
    log('preparing pre-check bundle (first time ~10 s)…');
    await ensureBundle();
    log(`pre-checks ready in ${Date.now() - t} ms`);
    precheck = (ws) => precheckWorkspace(ws, { nativeManifest: project.nativeManifest ?? {} });
  }

  // ---------- host + chat ----------
  const port = Number(opt.port);
  const publicUrl = opt.url ?? `ws://localhost:${port}`;
  let host: Host;
  try {
    host = await createHost({ dir, port, bind: opt.host, publicUrl, log });
  } catch (e) {
    return fail((e as { code?: string }).code === 'EADDRINUSE' ? `port ${port} is already in use (another shapeshift serve running?)` : String((e as Error).message ?? e));
  }
  log(`starting opencode (${bin}) with model ${providerID}/${model.id}…`);
  const backend: AgentBackend = await createOpenCodeBackend({ bin, model, log });
  const chat = createChat({ host, backend, precheck, maxFixes: Number(opt['max-fixes']), log });
  chat.attach();

  chat.on((ev) => {
    switch (ev.type) {
      case 'user':
        log(`turn ${ev.turn} ← "${ev.text}"`);
        break;
      case 'text':
        if (opt.verbose) process.stdout.write(String(ev.delta));
        break;
      case 'tool':
        log(`   agent: ${ev.name}${ev.path ? ' ' + String(ev.path).replace(dir + '/', '') : ''}`);
        break;
      case 'status':
        log(`   ${ev.text}${ev.detail ? ' ' + ev.detail.slice(0, 400) : ''}`);
        break;
      case 'turn-end': {
        const reply = chat.transcript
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

  function printPairing() {
    const p = host.pairing();
    const link = `shapeshift://pair?url=${encodeURIComponent(p.url)}&token=${p.token}`;
    console.log(`
  Pairing (one-time code)
    url:    ${p.url}
    token:  ${p.token}
    link:   ${link}
    simulator:  xcrun simctl openurl booted "${link}"
`);
  }

  console.log(`
  shapeshift serve
    workspace:  ${dir}
    listening:  ws://${opt.host}:${port}  (phone uses ${publicUrl})
    agent:      opencode ${providerID}/${model.id}
    pre-checks: ${precheck ? 'on (type check + test render)' : 'off'}
    paired devices: ${Object.keys(host.devices).length}`);
  printPairing();
  console.log('  Commands: pair | status | say <message> | undo | reset | quit\n');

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

  if (process.stdin.isTTY || !process.stdin.readableEnded) {
    const rl = createInterface({ input: process.stdin });
    rl.on('line', (line) => {
      const cmd = line.trim();
      if (cmd === 'pair') printPairing();
      else if (cmd === 'status') {
        const cps = host.checkpoints();
        console.log(`  connected: ${host.connected().join(', ') || 'none'}; paired: ${Object.keys(host.devices).length}`);
        console.log(`  code sent: ${host.stats.codeSent} messages, ${host.stats.codeBytes} bytes; compiles: ${host.stats.compiles}`);
        console.log(`  head: ${cps[0]?.commit.slice(0, 8)} ${cps[0]?.subject}; checkpoints: ${cps.length}; agent session: ${chat.sessionId ?? 'none yet'}`);
      } else if (cmd === 'reset') {
        try {
          const r = chat.reset();
          if (r) log(`workspace reset (commit ${r.commit.slice(0, 8)}); \`undo\` brings it back`);
        } catch (e) {
          log('reset failed: ' + (e as Error).message);
        }
      } else if (cmd === 'undo') chat.undo().catch((e) => log('undo failed: ' + e.message));
      else if (cmd.startsWith('say ')) chat.send(cmd.slice(4).trim()).catch((e) => log('turn failed: ' + e.message));
      else if (cmd === 'quit' || cmd === 'exit') void shutdown();
      else if (cmd) console.log('  Commands: pair | status | say <message> | undo | reset | quit');
    });
  }
}
