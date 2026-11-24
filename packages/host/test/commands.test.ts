// The commands the host runs for the phone: the host sends their names in its welcome, runs them
// when the phone asks, and sends what they print back to that phone only.
import { bindCommands } from '@shapeshift/protocol';
import { afterEach, expect, it } from 'vitest';
import { createHost, type Host } from '../src/host.ts';
import { createMenu, type MenuRun } from '../src/menu.ts';
import { makeWorkspace, removeWorkspaces, sleep, startPhone, waitFor } from './helpers.ts';

let host: Host | undefined;
const phones: ReturnType<typeof startPhone>[] = [];
afterEach(async () => {
  for (const p of phones.splice(0)) p.stop();
  await host?.close();
  removeWorkspaces();
});

it('lists the phone commands in the welcome, runs them and replies to the phone that asked', async () => {
  const ran: string[] = [];
  const menu = createMenu(
    bindCommands<MenuRun>({
      reset: () => ran.push('reset'),
      pair: () => ran.push('pair'),
      'workspace-open': (a, reply) => (ran.push('open:' + a), reply(`switched to ${a}`)),
    }),
    { reset: '1', pair: '2' },
    () => {},
  );
  host = await createHost({ dir: makeWorkspace().dir });
  host.commands = menu.phone();
  host.onCommand = (_id, name, args, reply) => menu.run(name, args, reply);
  for (const deviceId of ['phone-1', 'phone-2']) {
    const phone = startPhone({ deviceId });
    phones.push(phone);
    const p = host.pairing();
    phone.client.connect(p.url, p.token);
    await waitFor(() => phone.client.status.state === 'connected');
  }
  const [one, two] = phones as [ReturnType<typeof startPhone>, ReturnType<typeof startPhone>];
  // Only the names: the phone has the texts (COMMANDS). Reset isn't offered: the phone has its own message.
  expect(one.commands.at(-1)).toEqual(['workspace-open']);

  one.client.command('workspace-open', ' Snake game ');
  expect(await waitFor(() => one.replies.length === 1)).toBe(true);
  expect(one.replies[0]).toEqual({ t: 'command-reply', name: 'workspace-open', text: 'switched to Snake game' });
  // Commands the phone may not run are ignored.
  one.client.command('pair');
  one.client.command('reset');
  await sleep(150);
  expect(ran).toEqual(['open:Snake game']);
  expect(two.replies).toEqual([]);
});
