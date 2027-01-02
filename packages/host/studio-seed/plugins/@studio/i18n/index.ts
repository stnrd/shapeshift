// The Studio's languages: English and Dutch. The language follows the phone (or the per-app
// language in Settings), read once at start from Hermes' Intl: no native module needed.
//
// It was i18next, which plugin code cannot import (the Studio's plugin has react, react-native,
// cordis, @shapeshift/runtime and the native modules, nothing else), and which was doing very
// little here: the key is the English text, there are two plurals in en.ts, and the only features
// used are `{{var}}` interpolation and `_one`/`_other` by `count`. That is the ~30 lines below.
//
// Components use useTranslation() (a t, no re-render: the language only changes when the app
// restarts); state code uses t(). en.ts holds only English plurals; nl.ts every text.
import { en } from './en';
import { nl } from './nl';

export type Language = 'en' | 'nl';

/** The values a text's `{{name}}` placeholders take; `count` also chooses a plural form. */
export type Vars = Record<string, string | number>;

/** The shape of t: what a helper that translates takes as its argument. */
export type TFn = (text: string, vars?: Vars) => string;

const DUTCH = /^nl\b/i;

/** The language for a locale: Dutch for any Dutch locale, English for everything else. */
export const languageOf = (locale: string): Language => (DUTCH.test(locale) ? 'nl' : 'en');

/** The phone's locale as a BCP 47 tag ("nl-NL"), read from Intl: the phone already has it. */
export function deviceLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    return 'en';
  }
}

let language: Language | null = null;
/** The language in use: the phone's, unless setLanguage() said otherwise. */
export const currentLanguage = (): Language => (language ??= languageOf(deviceLocale()));
/** Use another language (tests; the app restarts when the phone's language changes). */
export function setLanguage(next: Language | null) {
  language = next;
}

// What i18next did with these dictionaries, and nothing more: the English text is the key, so a
// plural is `_one` for one and `_other` for the rest, and both fall back to the key itself.
function lookup(text: string, vars: Vars | undefined): string {
  const dict = currentLanguage() === 'nl' ? nl : en;
  const count = vars?.count;
  const key = typeof count === 'number' ? `${text}${count === 1 ? '_one' : '_other'}` : text;
  return dict[key] ?? text;
}

function fill(text: string, vars: Vars | undefined): string {
  if (!vars) return text;
  return text.replace(/{{(\w+)}}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Translate an English text; `vars` fills in `{{name}}` and chooses a plural by `count`. */
export const t: TFn = (text, vars) => fill(lookup(text, vars), vars);

/**
 * Translate an English text that comes from a shared package rather than a t('…') literal: the
 * command list (COMMANDS in @shapeshift/protocol). The i18n test checks those texts by name.
 */
export const tShared = t;

/** What useTranslation() gives a component: the same t (the language is fixed for the session). */
export function useTranslation(): { t: TFn; tShared: TFn } {
  return { t, tShared };
}

/** The locale for formatting dates: the phone's, unless the UI fell back to another language. */
export function uiLocale(): string {
  const locale = deviceLocale();
  return languageOf(locale) === currentLanguage() ? locale : currentLanguage();
}
