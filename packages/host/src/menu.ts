// The numbered menu `shapeshift serve` shows in the terminal.
//
// Each line typed is a menu number or a command name ("1" or "reset"). An item with `confirm`
// asks first and only runs if the next line is "y" (reset is one keystroke away, so it is not run
// by accident).

export interface MenuItem {
  key: string;
  name: string;
  label: string;
  /** Question asked before running; the item runs only if the answer is yes. */
  confirm?: string;
  run(): void;
}

export function createMenu(items: MenuItem[], out: (text: string) => void = console.log) {
  let pending: MenuItem | null = null;

  const render = () =>
    '\n  Menu\n' +
    items.map((i) => `    ${i.key}  ${i.label}`).join('\n') +
    '\n  Type a number and press Enter. ? shows this menu.\n';

  function handle(line: string) {
    const input = line.trim();
    if (pending) {
      const item = pending;
      pending = null;
      if (/^y(es)?$/i.test(input)) item.run();
      else out('  cancelled');
      return;
    }
    if (!input) return;
    if (input === '?' || input === 'menu' || input === 'help') return out(render());
    const item = items.find((i) => i.key === input || i.name === input);
    if (!item) return out(`  unknown command "${input}"` + render());
    if (item.confirm) {
      pending = item;
      return out('  ' + item.confirm);
    }
    item.run();
  }

  return { render, handle };
}
