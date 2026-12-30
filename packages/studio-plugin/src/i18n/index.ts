// The Studio's languages: English and Dutch. The language follows the phone (or the per-app
// language in Settings), read once at start from Hermes' Intl: no native module needed. Changing
// it restarts the app on iOS; on Android it applies the next time the app starts.
//
// No i18next: plugin code bundles itself, and a project has no node_modules to bundle from (§6.1
// of apps/studio/docs/studio-as-a-plugin.md). Two plain objects and a lookup with the two things
// the app uses: {{placeholders}} and plurals (`count` picks _one / _other, as i18next did).
//
// Keys are the English text itself: t('Cancel'). en.ts holds only English plurals; nl.ts every text.
import { en } from './en';
import { nl } from './nl';

export type Language = 'en' | 'nl';

/** The phone's locale as a BCP 47 tag ("nl-NL"); also sent to the host so the agent knows it. */
export function deviceLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    return 'en';
  }
}

export const languageOf = (locale: string): Language => (/^nl\b/i.test(locale) ? 'nl' : 'en');

const TABLES: Record<Language, Record<string, string>> = { en, nl };

let language: Language = languageOf(deviceLocale());

/** For tests, and for a Settings screen that changes the language: the UI follows on the next render. */
export function setLanguage(next: Language) {
  language = next;
}

export const currentLanguage = (): Language => language;

const lookup = (text: string): string | undefined => TABLES[language][text];

function plural(text: string, count: number): string | undefined {
  // English keys are the singular text itself, so `text_one` is only there for languages that
  // spell it differently; without it, the key is the singular text (exactly as i18next fell back).
  const suffix = count === 1 ? '_one' : '_other';
  return TABLES[language][text + suffix] ?? lookup(text);
}

/**
 * Translate an English text, filling in {{placeholders}}. With `count`, the plural form is used.
 * An unknown text is shown as it is: English is the source language.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  const template = (vars && typeof vars.count === 'number' ? plural(text, vars.count) : undefined) ?? lookup(text) ?? text;
  if (!vars) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/**
 * Translate an English text that comes from a shared package rather than a t('…') literal: the
 * command list (COMMANDS in @shapeshift/protocol). The i18n test checks those texts by name.
 */
export const tShared = (text: string) => lookup(text) ?? text;

/** In a component: the same `t`, for the app's 14 screens and cards. */
export function useT(): typeof t {
  return t;
}

/** The locale for formatting dates: the phone's, unless the UI fell back to another language. */
export function uiLocale() {
  const locale = deviceLocale();
  return languageOf(locale) === language ? locale : language;
}
