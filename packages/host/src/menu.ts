// The numbered menu `shapeshift serve` shows in the terminal: the commands the host runs (COMMANDS
// in @shapeshift/protocol), some with a number to type instead of the name.
//
// Each line typed is a menu number or a command name ("1", "reset" or "/reset"); what follows the
// name is passed to the command (`/workspace-open 2`). Commands without a number are only listed as
// commands. A command with `confirm` asks first and only runs if the next line is "y" (reset is one
// keystroke away, so it is not run by accident).
//
// The commands marked `phone` can also be run from the phone's chat bar (`/workspace-open 2`): the
// host sends their names to the phone (phone()) and runs them with run() when the phone asks; the
// phone asks first when the command says to. What they print goes back to the phone.
import { parseCommand, type BoundCommand, type CommandName } from '@shapeshift/protocol';

/**
 * Runs a command. `args`: the rest of the line after the name, trimmed ("" after a number).
 * `reply`: where to print what it has to say (the terminal, or the phone that ran it).
 */
export type MenuRun = (args: string, reply: (text: string) => void) => void;

/** `keys`: the number to type for some commands. `out`: where the menu is printed; `reply`: where the commands print. */
export function createMenu(
  commands: BoundCommand<MenuRun>[],
  keys: Partial<Record<CommandName, string>>,
  out: (text: string) => void = console.log,
  reply = out,
) {
  let pending: { command: BoundCommand<MenuRun>; args: string } | null = null;

  const numbered = commands.filter((c) => keys[c.name]);
  const named = commands.filter((c) => !keys[c.name]);
  const render = () =>
    '\n  Menu\n' +
    numbered.map((c) => `    ${keys[c.name]}  ${c.summary}`).join('\n') +
    (named.length ? '\n\n  Commands\n' + named.map((c) => `    /${c.name}${c.args ? ' ' + c.args : ''}  ${c.summary}`).join('\n') : '') +
    '\n  Type a number or a command and press Enter. ? shows this menu.\n';

  function handle(line: string) {
    const input = line.trim();
    if (pending) {
      const { command, args } = pending;
      pending = null;
      if (/^y(es)?$/i.test(input)) command.run(args, reply);
      else out('  cancelled');
      return;
    }
    if (!input) return;
    if (input === '?' || input === 'menu' || input === 'help') return out(render());
    const byKey = numbered.find((c) => keys[c.name] === input);
    const called = byKey ? { command: byKey, args: '' } : parseCommand(commands, input);
    if (!called) return out(`  unknown command "${input}"` + render());
    const { command, args } = called;
    if (command.confirm) {
      pending = called;
      return out(`  ${command.confirm.question} ${command.confirm.detail} [y/N]`);
    }
    command.run(args, reply);
  }

  const forPhone = commands.filter((c) => c.phone);
  /** The names of the commands the phone may run. */
  const phone = () => forPhone.map((c) => c.name);
  /** Run a command the phone asked for (it asked first if needed); false if it isn't one of phone(). */
  function run(name: string, args: string, reply: (text: string) => void) {
    const command = forPhone.find((c) => c.name === name);
    if (!command) return false;
    command.run(args, reply);
    return true;
  }

  return { render, handle, phone, run };
}
