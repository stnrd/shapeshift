// The numbered menu `shapeshift serve` shows in the terminal.
//
// Each line typed is a menu number or a command name ("1", "reset" or "/reset"); what follows the
// name is passed to the item (`/workspace-open 2`). Items without a number are only listed as
// commands. An item with `confirm` asks first and only runs if the next line is "y" (reset is one
// keystroke away, so it is not run by accident).
//
// Items marked `phone` can also be run from the phone's chat bar (`/workspace-open 2`): the host
// sends their names and labels to the phone, which lists them when "/" is typed (phone()), and runs
// them with run() when the phone asks. What they print goes back to the phone.

import type { CommandInfo } from '@shapeshift/protocol';

export interface MenuItem {
  /** The number to type; items without one are commands only (`/name`). */
  key?: string;
  name: string;
  label: string;
  /** What the command takes, for the menu (e.g. "<name>"). */
  args?: string;
  /** Question asked before running; the item runs only if the answer is yes. */
  confirm?: string;
  /** Also offered on the phone. Not for items with `confirm`: the phone doesn't ask. */
  phone?: boolean;
  /**
   * `args`: the rest of the line after the name, trimmed ("" after a number). `reply`: where to
   * print what it has to say (the terminal, or the phone that ran it).
   */
  run(args: string, reply: (text: string) => void): void;
}

/** `out`: where the menu is printed; `reply`: where the items print what they have to say. */
export function createMenu(items: MenuItem[], out: (text: string) => void = console.log, reply = out) {
  let pending: { item: MenuItem; args: string } | null = null;

  const numbered = items.filter((i) => i.key);
  const commands = items.filter((i) => !i.key);
  const render = () =>
    '\n  Menu\n' +
    numbered.map((i) => `    ${i.key}  ${i.label}`).join('\n') +
    (commands.length ? '\n\n  Commands\n' + commands.map((i) => `    /${i.name}${i.args ? ' ' + i.args : ''}  ${i.label}`).join('\n') : '') +
    '\n  Type a number or a command and press Enter. ? shows this menu.\n';

  function handle(line: string) {
    const input = line.trim();
    if (pending) {
      const { item, args } = pending;
      pending = null;
      if (/^y(es)?$/i.test(input)) item.run(args, reply);
      else out('  cancelled');
      return;
    }
    if (!input) return;
    if (input === '?' || input === 'menu' || input === 'help') return out(render());
    const [word = '', ...rest] = input.replace(/^\//, '').split(/\s+/);
    const args = rest.join(' ');
    const item = items.find((i) => (i.key && i.key === input) || i.name === word);
    if (!item) return out(`  unknown command "${input}"` + render());
    if (item.confirm) {
      pending = { item, args: item.key === input ? '' : args };
      return out('  ' + item.confirm);
    }
    item.run(item.key === input ? '' : args, reply);
  }

  const phoneItems = items.filter((i) => i.phone && !i.confirm);
  /** The commands the phone may run, for its list. */
  const phone = (): CommandInfo[] => phoneItems.map(({ name, label, args }) => ({ name, label, ...(args && { args }) }));
  /** Run a command the phone asked for; false if it isn't one of phone(). */
  function run(name: string, args: string, reply: (text: string) => void) {
    const item = phoneItems.find((i) => i.name === name);
    if (!item) return false;
    item.run(args, reply);
    return true;
  }

  return { render, handle, phone, run };
}
