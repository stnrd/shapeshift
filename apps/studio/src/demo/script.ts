// What the demo can do: build a food scanner (the opening message), put a Snake game in an app
// library, make the snake rainbow, and add a fireworks app. The plugins are the ones an agent wrote
// in a real session (demo/plugins, compiled into bundles.generated.ts by demo/build.mjs). Anything
// else gets an answer that says this is a demo and what to try, and how to leave it, in the user's
// language.
import { BUNDLES } from './bundles.generated';
import type { Bundle, Script } from './host';

/**
 * Translates an English text, as the Studio's i18n does. The demo's words are the app's, not the
 * computer's: the Studio plugin passes its own t() when it starts the demo (ctx.host.startDemo).
 */
export type TextFn = (text: string) => string;

/** The demo app: which of the four changes it has. The rainbow only comes after Snake. */
export interface DemoApp {
  scanner: boolean;
  snake: boolean;
  rainbow: boolean;
  fireworks: boolean;
}

const wantsScanner = /food|scan|barcode|nutri|voedsel|eten|streepjescode/i;
const wantsSnake = /snake|slang|librar|bibliothe/i;
const wantsRainbow = /rainbow|regenboog|faster|sneller|colou?r|kleur/i;
const wantsFireworks = /firework|vuurwerk/i;

export function demoScript(t: TextFn): Script<DemoApp> {
  const scannerPrompt = () => t('Make a food scanner: scan a barcode and show the Nutri-Score and nutrition facts');
  const snakePrompt = () => t('Make a Snake game, in an app library');
  const rainbowPrompt = () => t('Make the snake rainbow and faster every 5 points');
  const fireworksPrompt = () => t('Make a fireworks app: tap the screen to launch fireworks');

  /** Snake and fireworks are apps in the library, which is then the home screen. */
  const hasLibrary = (app: DemoApp) => app.snake || app.fireworks;

  function plugins(app: DemoApp): Record<string, Bundle> {
    const library = hasLibrary(app);
    return {
      ...(app.scanner && { 'food-scanner': library ? BUNDLES.scanner : BUNDLES.scannerHome }),
      ...(library && { library: BUNDLES.library }),
      ...(app.snake && { snake: app.rainbow ? BUNDLES.snakeRainbow : BUNDLES.snake }),
      ...(app.fireworks && { fireworks: BUNDLES.fireworks }),
    };
  }

  function suggestions(app: DemoApp) {
    if (!app.scanner) return [scannerPrompt()];
    if (!app.snake) return [snakePrompt()];
    return [...(app.rainbow ? [] : [rainbowPrompt()]), ...(app.fireworks ? [] : [fireworksPrompt()])];
  }

  const libraryNow = () => t('Your phone now opens on a library of apps, sorted into groups, with a search bar');

  return {
    empty: { scanner: false, snake: false, rainbow: false, fireworks: false },
    opening: scannerPrompt,
    plugins,
    suggestions,

    respond(app, text) {
      if (app.snake && !app.rainbow && wantsRainbow.test(text)) {
        return {
          app: { ...app, rainbow: true },
          plugin: 'snake',
          title: t('Rainbow snake that speeds up'),
          details: [t('The snake is rainbow-coloured, and the colours move along its body'), t('Every 5 points it moves faster'), t('Your level shows next to your best score')],
        };
      }
      if (!app.snake && wantsSnake.test(text)) {
        return {
          app: { ...app, snake: true },
          plugin: 'snake',
          title: t('Added an app library with Snake'),
          details: [
            ...(hasLibrary(app) ? [] : [libraryNow()]),
            t('Snake is under Games: swipe or use the arrow buttons, and your best score is saved'),
            ...(app.scanner && !hasLibrary(app) ? [t('The food scanner is under Food & Drink')] : []),
          ],
        };
      }
      if (!app.fireworks && wantsFireworks.test(text)) {
        return {
          app: { ...app, fireworks: true },
          plugin: 'fireworks',
          title: t('Added a fireworks app'),
          details: [
            ...(hasLibrary(app) ? [] : [libraryNow()]),
            t('Open Fireworks from Entertainment in your library'),
            t('Tap the night sky: a rocket flies up and bursts where you tapped'),
            t('Each burst gets a random colour and shape, and you can launch several at once'),
          ],
        };
      }
      if (!app.scanner && wantsScanner.test(text)) {
        return {
          app: { ...app, scanner: true },
          plugin: 'food-scanner',
          title: t('Added a food scanner'),
          details: [
            t('Point the camera at a product’s barcode'),
            t('See its Nutri-Score and nutrition per 100 g, from Open Food Facts'),
            t('Your recent scans are saved: tap one to see it again'),
            ...(hasLibrary(app) ? [t('The food scanner is under Food & Drink')] : []),
          ],
        };
      }

      const tries = suggestions(app);
      const intro = t('You’re in demo mode: this phone isn’t connected to a computer, so I can’t make that change.');
      const leave = t('To leave the demo and pair with your own computer, type `/unpair`.');
      const offer = tries.length ? t('Try one of these:') : t('That’s everything the demo can do. You can still undo, or go back to an earlier version in the Checkpoints tab.');
      return { reply: [intro, [offer, ...tries.map((s) => `- ${s}`)].join('\n'), leave].join('\n\n') };
    },
  };
}
