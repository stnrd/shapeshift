// The serve menu: numbers and names both work, and reset only runs after an explicit yes.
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
});
