// The serve menu: numbers and names both work, commands take arguments, and reset only runs after
// an explicit yes.
import { bindCommands } from '@shapeshift/protocol';
import { describe, expect, it } from 'vitest';
import { createMenu, type MenuRun } from '../src/menu.ts';

function setup() {
  const calls: string[] = [];
  const out: string[] = [];
  const menu = createMenu(
    bindCommands<MenuRun>({ reset: () => calls.push('reset'), pair: () => calls.push('pair') }),
    { reset: '1', pair: '2' },
    (t) => out.push(t),
  );
  return { menu, calls, out };
}

describe('serve menu', () => {
  it('runs an item by number or by name', () => {
    const { menu, calls } = setup();
    menu.handle('2');
    menu.handle(' pair ');
    menu.handle('/PAIR');
    expect(calls).toEqual(['pair', 'pair', 'pair']);
  });

  it('reset asks first and only runs on yes', () => {
    const { menu, calls, out } = setup();
    menu.handle('1');
    expect(out.at(-1)).toContain('Start from scratch? All plugins are removed');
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
    expect(out.at(-1)).toContain('1  Start from scratch');
    menu.handle('pair now'); // pair takes nothing
    expect(out.at(-1)).toContain('unknown command "pair now"');
    expect(calls).toEqual([]);
  });

  it('/commands take the rest of the line; numbers take none', () => {
    const calls: string[] = [];
    const out: string[] = [];
    const menu = createMenu(
      bindCommands<MenuRun>({
        'project-list': (a) => calls.push('list:' + a),
        'project-open': (a) => calls.push('open:' + a),
        'project-new': (a) => calls.push('new:' + a),
      }),
      { 'project-list': '3' },
      (t) => out.push(t),
    );
    menu.handle('/project-open 2');
    menu.handle('project-open  Snake   game ');
    menu.handle('3');
    menu.handle('/project-list');
    menu.handle('/project-new Todo list');
    expect(calls).toEqual(['open:2', 'open:Snake game', 'list:', 'list:', 'new:Todo list']);
    menu.handle('?');
    expect(out.at(-1)).toContain('3  List the projects');
    expect(out.at(-1)).toContain('/project-open <number|name>  Switch to a project');
    menu.handle('/nope');
    expect(out.at(-1)).toContain('unknown command "/nope"');
  });

  it('offers the phone the commands marked for it, and runs only those for it', () => {
    const calls: string[] = [];
    const replies: string[] = [];
    const menu = createMenu(
      bindCommands<MenuRun>({
        reset: () => calls.push('reset'),
        pair: () => calls.push('pair'),
        'project-list': (_a, reply) => reply('the list'),
        'project-open': (a) => calls.push('open:' + a),
      }),
      { reset: '1', pair: '2', 'project-list': '3' },
      () => {},
    );
    expect(menu.phone()).toEqual(['project-list', 'project-open']);
    expect(menu.run('project-open', '2', (t) => replies.push(t))).toBe(true);
    expect(menu.run('project-list', '', (t) => replies.push(t))).toBe(true);
    expect(menu.run('reset', '', (t) => replies.push(t))).toBe(false); // the phone has its own message
    expect(menu.run('pair', '', (t) => replies.push(t))).toBe(false);
    expect(calls).toEqual(['open:2']);
    expect(replies).toEqual(['the list']);
  });

  it('items print to `reply`, the menu itself to `out`', () => {
    const out: string[] = [];
    const replies: string[] = [];
    const menu = createMenu(
      bindCommands<MenuRun>({ 'project-list': (_a, reply) => reply('the list') }),
      { 'project-list': '3' },
      (t) => out.push(t),
      (t) => replies.push(t),
    );
    menu.handle('3');
    menu.handle('?');
    expect(replies).toEqual(['the list']);
    expect(out).toHaveLength(1);
  });
});
