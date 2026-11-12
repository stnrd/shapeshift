// What the demo can do: build Snake (the opening message), make it red, and turn the app into a
// to-do list with Snake behind it. The plugins are the ones an agent wrote in a real session
// (demo/plugins, compiled into bundles.generated.ts by demo/build.mjs). Anything else gets an
// answer that says this is a demo and what to try, and how to leave it.
import { t } from '../i18n';
import { BUNDLES } from './bundles.generated';
import type { Bundle, Script } from './host';

/** The demo app: which of the three changes it has. Red and the list only come after Snake. */
export interface DemoApp {
  snake: boolean;
  red: boolean;
  todo: boolean;
}

const wantsSnake = /snake|nokia|3310/i;
const wantsRed = /\b(red|rood|rode)\b/i;
const wantsTodo = /to-?\s?do|\blist\b|lijst|\btaken\b/i;

const snakePrompt = () => t('I would like you to write the snake game and do it Nokia 3310 style.');

function plugins(app: DemoApp): Record<string, Bundle> {
  if (!app.snake) return {};
  if (app.todo) return { snake: app.red ? BUNDLES.snakeRedScreen : BUNDLES.snakeScreen, todo: BUNDLES.todo };
  return { snake: app.red ? BUNDLES.snakeRed : BUNDLES.snake };
}

function suggestions(app: DemoApp) {
  if (!app.snake) return [snakePrompt()];
  return [...(app.red ? [] : [t('Change the background colour to red')]), ...(app.todo ? [] : [t('Make it into a to-do app now')])];
}

export const demoScript: Script<DemoApp> = {
  empty: { snake: false, red: false, todo: false },
  opening: snakePrompt,
  plugins,
  suggestions,

  respond(app, text) {
    if (!app.snake && wantsSnake.test(text)) {
      return {
        app: { snake: true, red: false, todo: false },
        plugin: 'snake',
        title: t('Added Nokia-style Snake game'),
        details: [
          t('Steer by swiping on the green screen or tapping 2, 4, 6 and 8'),
          t('Press 5 to start or pause'),
          t('Choose a speed from level 1 to 9 and turn walls on or off'),
          t('The app saves your high score'),
        ],
      };
    }
    if (app.snake && !app.red && wantsRed.test(text)) {
      return {
        app: { ...app, red: true },
        plugin: 'snake',
        title: t('The phone is now red'),
        details: [t('The Nokia case and the edge of the screen are red'), t('The keys have dark red digits')],
      };
    }
    if (app.snake && !app.todo && wantsTodo.test(text)) {
      return {
        app: { ...app, todo: true },
        plugin: 'todo',
        title: t('Added a to-do list'),
        details: [t('Add tasks, tick them off and delete them'), t('Clear all finished tasks at once'), t('Snake is still there behind the button at the top')],
      };
    }

    const tries = suggestions(app);
    const intro = t('You’re in demo mode: this phone isn’t connected to a computer, so I can’t make that change.');
    const leave = t('To leave the demo and pair with your own computer, type `/unpair`.');
    const offer = tries.length ? t('Here is what you can ask for:') : t('You have seen everything the demo can do. Undo and the Checkpoints tab still work.');
    return { reply: [intro, [offer, ...tries.map((s) => `- ${s}`)].join('\n'), leave].join('\n\n') };
  },
};
