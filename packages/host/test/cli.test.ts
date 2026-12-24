// The `shapeshift` command as a user runs it: a real process with a stand-in agent (fake-pi), driven
// by typing in its menu and by commands from a phone. Covers what lives between the parts: starting,
// the menu, projects (each switch restarts the agent there) and stopping.
import { STUDIO_FINGERPRINT } from '@shapeshift/protocol';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fixture, sleep, startPhone, waitFor } from './helpers.ts';

const BIN = fileURLToPath(new URL('../bin/shapeshift.js', import.meta.url));
const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text testID="title">${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

let home: string;
const running: ChildProcessWithoutNullStreams[] = [];
const phones: ReturnType<typeof startPhone>[] = [];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'shapeshift-cli-'));
});
afterEach(async () => {
  for (const p of phones.splice(0)) p.stop();
  for (const c of running.splice(0)) {
    if (c.exitCode !== null) continue;
    c.kill('SIGKILL');
    await new Promise((r) => c.once('close', r));
  }
  rmSync(home, { recursive: true, force: true });
});

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => done(port));
    });
  });

/** `shapeshift <args>`; `said(re)` waits for output since the last `type()`. */
function shapeshift(...args: string[]) {
  const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, PATH: '/usr/bin:/bin' } });
  running.push(child);
  let all = '';
  let from = 0;
  const add = (d: Buffer) => void (all += d);
  child.stdout.on('data', add);
  child.stderr.on('data', add);
  const exit = new Promise<number | null>((r) => child.once('close', r));
  return {
    child,
    exit,
    type(line: string) {
      from = all.length;
      child.stdin.write(line + '\n');
    },
    async said(re: RegExp) {
      if (!(await waitFor(() => re.test(all.slice(from)), 30_000))) throw new Error(`no ${re} in:\n${all.slice(from)}`);
      return all.slice(from).match(re)!;
    },
  };
}

async function serve(...args: string[]) {
  const port = await freePort();
  const cli = shapeshift('--home', home, '--port', String(port), '--agent', 'pi', '--agent-bin', fixture('fake-pi.mjs'), '--no-precheck', ...args);
  const [, token] = await cli.said(/token: +(\w+)/);
  await cli.said(/Type a number or a command/);
  return { ...cli, port, token: token! };
}

async function connect(s: { port: number; token: string }) {
  const phone = startPhone({ fingerprint: STUDIO_FINGERPRINT, healthMs: 20, rn: { Text: 'Text' } });
  phones.push(phone);
  phone.client.connect(`ws://127.0.0.1:${s.port}`, s.token);
  expect(await waitFor(() => phone.client.status.state === 'connected')).toBe(true);
  return phone;
}

const projects = () => JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')) as { active: string; list: { id: string; name: string; dir: string }[] };

it('starts with one project, prints a pairing link, and stops with the menu', async () => {
  const s = await serve();
  await s.said(/project: +My app/);
  await s.said(new RegExp(`link: +shapeshift://pair\\?url=ws%3A%2F%2Flocalhost%3A${s.port}&token=${s.token}`));
  s.type('2'); // another code
  expect((await s.said(/token: +(\w+)/))[1]).not.toBe(s.token);
  s.type('0');
  expect(await s.exit).toBe(0);
});

it('makes, opens, renames and lists projects from the terminal', async () => {
  const s = await serve();
  s.type('/project-new Snake game');
  await s.said(/switched to "Snake game"/);
  expect(projects().list.map((p) => p.name)).toEqual(['My app', 'Snake game']);
  expect(projects().active).toBe(projects().list[1]!.id);
  s.type('/project-open snake game');
  await s.said(/already in "Snake game"/);
  await sleep(200); // the agent restarts after "switched to"
  s.type('/project-open 1');
  await s.said(/switched to "My app"/);
  s.type('/project-rename 2 Snake');
  await s.said(/renamed "Snake game" to "Snake"/);
  s.type('/project-rename 2');
  await s.said(/give the project a name/);
  s.type('/project-open 7');
  await s.said(/no project "7"/);
  s.type('3');
  await s.said(/\* +1 +My app +opened .*\n +2 +Snake +opened/);
  s.type('/project-delete 1');
  await s.said(/Delete this project\?.*\[y\/N\]/);
  s.type('n');
  await s.said(/cancelled/);
  s.type('/project-delete 1');
  s.type('y');
  await s.said(/switched to "Snake"[^]*deleted "My app"/);
  expect(projects().list.map((p) => p.name)).toEqual(['Snake']);
});

it('switches the phone with it: its own app, chat and agent in each project', async () => {
  const s = await serve();
  const phone = await connect(s);
  expect(phone.commands.at(-1)).toEqual(expect.arrayContaining(['project-list', 'project-new', 'project-open', 'project-rename', 'clear']));
  const write = (n: number, title: string) => {
    const dir = join(projects().list[n]!.dir, 'plugins', 'home');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.tsx'), screen(title));
  };
  const turns = () => phone.chat.filter((e) => e.type === 'turn-end').length;

  write(0, 'first');
  phone.client.chat('make the first');
  expect(await waitFor(() => phone.title() === 'first' && turns() === 1, 20_000)).toBe(true);
  await s.said(/turn 1 ← "make the first"[^]*reply: You said: .*make the first[^]*turn 1 succeeded in \d+ ms/);

  phone.client.command('project-new', 'Second');
  expect(await waitFor(() => phone.replies.some((r) => /switched to "Second"/.test(r.text)))).toBe(true);
  expect(await waitFor(() => phone.title() === 'blank' && phone.snapshots.at(-1)?.entries.length === 0)).toBe(true);
  await sleep(300);
  write(1, 'second');
  phone.client.chat('make the second');
  expect(await waitFor(() => phone.title() === 'second' && turns() === 2, 20_000)).toBe(true);

  phone.client.command('project-open', '1');
  expect(await waitFor(() => phone.title() === 'first' && phone.snapshots.at(-1)?.entries.some((e) => e.entry.type === 'user' && e.entry.text === 'make the first'))).toBe(true);
  await sleep(300);
  s.type('1');
  await s.said(/Start from scratch\?/);
  s.type('y');
  await s.said(/project reset \(commit \w{8}\)/);
  expect(await waitFor(() => phone.title() === 'blank')).toBe(true);
  s.type('clear');
  await s.said(/chat cleared/);
});

it('--project serves only that folder, without project commands, and keeps the pairing inside it', async () => {
  const dir = join(home, 'one');
  const s = await serve('--project', dir);
  const phone = await connect(s);
  expect(phone.commands.at(-1)).toEqual(['clear']);
  expect(await waitFor(() => phone.rt.data.scope === 'one')).toBe(true);
  expect(Object.keys(JSON.parse(readFileSync(join(dir, '.shapeshift', 'devices.json'), 'utf8')))).toEqual(['phone-1']);
  s.type('/project-list');
  await s.said(/unknown command/);
});

it('says what is wrong and stops when it cannot start', async () => {
  const fails = async (re: RegExp, ...args: string[]) => {
    const c = shapeshift(...args);
    await c.said(re);
    expect(await c.exit).toBe(1);
  };
  await fails(/unknown command "sevre"/, 'sevre');
  const at = ['--home', home, '--no-precheck'];
  await fails(/unknown --agent "nope"; one of: opencode/, ...at, '--agent', 'nope');
  await fails(/pi not found; install pi/, ...at, '--agent', 'pi', '--agent-bin', '/nonexistent/pi');
  const s = await serve();
  await fails(new RegExp(`port ${s.port} is already in use`), ...at, '--port', String(s.port), '--agent', 'pi', '--agent-bin', fixture('fake-pi.mjs'));
});
