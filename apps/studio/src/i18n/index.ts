// The Studio's languages: English and Dutch. The language follows the phone (or the per-app
// language in Settings), read once at start from Hermes' Intl: no native module needed. Changing
// it restarts the app on iOS; on Android it applies the next time the app starts.
//
// Components use useTranslation() from react-i18next; state code (alerts, notices, toasts) uses t().
// Keys are the English text itself: t('Cancel'). en.ts holds only English plurals; nl.ts every text.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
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

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, nl: { translation: nl } },
  lng: languageOf(deviceLocale()),
  fallbackLng: 'en',
  // English text is the key, so dots and colons in it are just text.
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false }, // React escapes already
  initAsync: false, // resources are bundled, so t() works right after import
});

export const t = i18n.t.bind(i18n);
/**
 * Translate an English text that comes from a shared package rather than a t('…') literal: the
 * command list (COMMANDS in @shapeshift/protocol). The i18n test checks those texts by name.
 */
export const tShared = (text: string) => i18n.t(text);
/** The locale for formatting dates: the phone's, unless the UI fell back to another language. */
export function uiLocale() {
  const locale = deviceLocale();
  return languageOf(locale) === i18n.language ? locale : i18n.language;
}

export default i18n;

