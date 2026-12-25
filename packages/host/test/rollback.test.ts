// Going to any checkpoint from the phone (`rollback { to }`): back, forward and to the empty app,
// with undo after it. The phone is the real device client; the agent is scripted.
import { ROOT } from '@shapeshift/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createChat, type Chat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { fakeBackend, makeProject, removeProjects, sleep, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text testID="title">${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

const ws = makeProject();
const names = ['v1', 'v2', 'v3', 'v4'];
const backend = fakeBackend(names.map((n) => () => ws.write('home', screen(n))));
const features: string[][] = [];
let host: Host;
let chat: Chat;
let phone: ReturnType<typeof startPhone>;
let ids: string[];
const at = (title: string, current: string) => waitFor(() => phone.title() === title && phone.histories.at(-1)?.current === current);
const lastError = () => phone.chat.findLast((e) => e.type === 'error')?.message;

beforeAll(async () => {
  host = await createHost({ dir: ws.dir });
  chat = createChat({ host, backend, deviceWaitMs: 50 });
  chat.attach();
  phone = startPhone({ healthMs: 20, rn: { Text: 'Text' }, onFeatures: (f) => features.push(f) });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.client.status.state === 'connected');
  for (const n of names) await chat.send(n);
  ids = host.history().checkpoints.map((c) => c.id);
});
afterAll(async () => {
  phone.stop();
  await host.close();
  removeProjects();
});

it('the host says it can', () => {
  expect(features.at(-1)).toContain('rollback');
});

it('goes back three versions, forward again, and undo returns to where the app was', async () => {
  expect(await at('v4', ids[3]!)).toBe(true);
  phone.client.rollback(ids[0]!);
  expect(await at('v1', ids[0]!)).toBe(true);
  expect(phone.chat.at(-1)).toMatchObject({ type: 'rolled-back', current: ids[0] });
  phone.client.rollback(ids[2]!);
  expect(await at('v3', ids[2]!)).toBe(true);
  phone.client.undo();
  expect(await at('v1', ids[0]!)).toBe(true);
  expect(host.history().checkpoints).toHaveLength(4); // none added, none lost
  expect(host.busy).toBe(false);
});

it('goes to the empty app, which forgets the conversation, and back', async () => {
  phone.client.rollback(ROOT);
  expect(await at('blank', ROOT)).toBe(true);
  expect(chat.sessionId).toBeNull();
  phone.client.rollback(ids[3]!);
  expect(await at('v4', ids[3]!)).toBe(true);
  expect(chat.sessionId).toBe('ses_fork');
});

it('refuses anything but an exact id from the list, and changes nothing', async () => {
  const head = host.head();
  for (const to of ['', ids[0]!.slice(0, 8), 'HEAD~1', head]) {
    await expect(chat.goTo(to)).rejects.toMatchObject({ code: 'not-found' });
  }
  await expect(chat.goTo(ids[3]!)).rejects.toMatchObject({ code: 'invalid' }); // already there
  phone.client.rollback('');
  expect(await waitFor(() => /no longer exists/.test(lastError() ?? ''))).toBe(true); // the phone hears about it
  expect(host.head()).toBe(head);
});

it('refuses while the agent works', async () => {
  const turn = chat.send('nothing to do');
  phone.client.rollback(ids[0]!);
  expect(await waitFor(() => /still working/.test(lastError() ?? ''))).toBe(true);
  await turn;
  expect(host.history().current).toBe(ids[3]);
});

it('shows that it is undoing, and is busy meanwhile', async () => {
  const seen: [string, boolean][] = [];
  const off = chat.on((e) => e.type === 'status' && seen.push([e.phase ?? '', host.busy]));
  await chat.goTo(ids[1]!);
  off();
  expect(seen).toEqual([['undoing', true]]);
});

it('ignores a rollback that names no checkpoint, and any once the chat is detached', async () => {
  const errors = phone.chat.filter((e) => e.type === 'error').length;
  phone.client.rollback(7 as unknown as string);
  await sleep(100); // it has to arrive while the chat still listens
  chat.detach();
  expect(host.onRollback).toBeNull();
  phone.client.rollback(ids[0]!);
  await sleep(100);
  expect(phone.chat.filter((e) => e.type === 'error')).toHaveLength(errors);
  expect(host.history().current).toBe(ids[1]);
});
