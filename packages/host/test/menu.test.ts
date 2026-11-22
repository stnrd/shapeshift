// The serve menu: numbers and names both work, commands take arguments, and reset only runs after
// an explicit yes.
import { describe, expect, it } from 'vitest';
import { createMenu } from '../src/menu.ts';

function setup() {
  const calls: string[] = [];
  const out: string[] = [];
  const menu = createMenu(
    [
      { key: '1', name: 'reset', label: 'reset', confirm: 'Sure? [y/N]', run: () => calls.push('reset') },
      { key: '2', name: 'pair', label: 'pair', run: () => calls.push('pair') },
    ],
    (t) => out.push(t),
  );
  return { menu, calls, out };
}

describe('serve menu', () => {
  it('runs an item by number or by name', () => {
    const { menu, calls } = setup();
    menu.handle('2');
    menu.handle(' pair ');
    expect(calls).toEqual(['pair', 'pair']);
  });

  it('reset asks first and only runs on yes', () => {
    const { menu, calls, out } = setup();
    menu.handle('1');
    expect(out.at(-1)).toContain('Sure?');
    menu.handle('');
    expect(calls).toEqual([]);
    menu.handle('1');
    menu.handle('n');
    expect(calls).toEqual([]);
    menu.handle('reset');
    menu.handle('y');
    expect(calls).toEqual(['reset']);
  });

  it('unknown input and ? show the menu; an empty line does nothing', () => {
    const { menu, calls, out } = setup();
    menu.handle('');
    expect(out).toEqual([]);
    menu.handle('9');
    expect(out.at(-1)).toContain('unknown command "9"');
    menu.handle('?');
    expect(out.at(-1)).toContain('1  reset');
    expect(calls).toEqual([]);
  });

  it('/commands take the rest of the line; numbers take none', () => {
    const calls: string[] = [];
    const out: string[] = [];
    const menu = createMenu(
      [
        { key: '3', name: 'workspace-list', label: 'list', run: (a) => calls.push('list:' + a) },
        { name: 'workspace-open', args: '<number|name>', label: 'open', run: (a) => calls.push('open:' + a) },
        { name: 'workspace-new', args: '<name>', label: 'new', confirm: 'Sure?', run: (a) => calls.push('new:' + a) },
      ],
      (t) => out.push(t),
    );
    menu.handle('/workspace-open 2');
    menu.handle('workspace-open  Snake   game ');
    menu.handle('3');
    menu.handle('/workspace-list');
    menu.handle('/workspace-new Todo list');
    menu.handle('y');
    expect(calls).toEqual(['open:2', 'open:Snake game', 'list:', 'list:', 'new:Todo list']);
    menu.handle('?');
    expect(out.at(-1)).toContain('3  list');
    expect(out.at(-1)).toContain('/workspace-open <number|name>  open');
    menu.handle('/nope');
    expect(out.at(-1)).toContain('unknown command "/nope"');
  });

  it('offers the phone items without a confirm, and runs only those for it', () => {
    const calls: string[] = [];
    const replies: string[] = [];
    const menu = createMenu(
      [
        { key: '1', name: 'reset', label: 'reset', confirm: 'Sure?', phone: true, run: () => calls.push('reset') },
        { key: '2', name: 'pair', label: 'pair', run: () => calls.push('pair') },
        { key: '3', name: 'workspace-list', label: 'list', phone: true, run: (_a, reply) => reply('the list') },
        { name: 'workspace-open', args: '<number|name>', label: 'open', phone: true, run: (a) => calls.push('open:' + a) },
      ],
      () => {},
    );
    expect(menu.phone()).toEqual([
      { name: 'workspace-list', label: 'list' },
      { name: 'workspace-open', label: 'open', args: '<number|name>' },
    ]);
    expect(menu.run('workspace-open', '2', (t) => replies.push(t))).toBe(true);
    expect(menu.run('workspace-list', '', (t) => replies.push(t))).toBe(true);
    expect(menu.run('reset', '', (t) => replies.push(t))).toBe(false);
    expect(menu.run('pair', '', (t) => replies.push(t))).toBe(false);
    expect(calls).toEqual(['open:2']);
    expect(replies).toEqual(['the list']);
  });

  it('items print to `reply`, the menu itself to `out`', () => {
    const out: string[] = [];
    const replies: string[] = [];
    const menu = createMenu([{ key: '3', name: 'workspace-list', label: 'list', run: (_a, reply) => reply('the list') }], (t) => out.push(t), (t) => replies.push(t));
    menu.handle('3');
    menu.handle('?');
    expect(replies).toEqual(['the list']);
    expect(out).toHaveLength(1);
  });
});
