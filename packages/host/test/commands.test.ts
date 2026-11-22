// The terminal menu's commands on the phone: the host sends the ones the phone may run in its
// welcome, runs them when the phone asks, and sends what they print back to that phone only.
import { afterEach, expect, it } from 'vitest';
import { createHost, type Host } from '../src/host.ts';
import { createMenu } from '../src/menu.ts';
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
    [
      { key: '1', name: 'reset', label: 'reset', confirm: 'Sure?', phone: true, run: () => ran.push('reset') },
      { key: '2', name: 'pair', label: 'pair a device', run: () => ran.push('pair') },
      { name: 'workspace-open', args: '<number|name>', label: 'switch', phone: true, run: (a, reply) => (ran.push('open:' + a), reply(`switched to ${a}`)) },
    ],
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
  // Items with a confirm (reset) are not offered: the phone has its own, which asks.
  expect(one.commands.at(-1)).toEqual([{ name: 'workspace-open', label: 'switch', args: '<number|name>' }]);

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
