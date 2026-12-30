/// <reference types="node" />
// Every text the Studio shows is translated, and the two dictionaries stay honest: this scans the
// Studio's own plugin (packages/host/studio-seed/plugins/@studio) for t('…') literals. The demo
// script is scanned too: its words are the Studio's (the plugin passes its t() to the demo host).
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { COMMANDS } from '@shapeshift/runtime';
import { currentLanguage, deviceLocale, languageOf, setLanguage, t, uiLocale } from '../../../packages/host/studio-seed/plugins/@studio/i18n';
import { en } from '../../../packages/host/studio-seed/plugins/@studio/i18n/en';
import { nl } from '../../../packages/host/studio-seed/plugins/@studio/i18n/nl';
import { phoneCommands } from '../../../packages/host/studio-seed/plugins/@studio/actions';

jest.mock('../../../packages/host/studio-seed/plugins/@studio/link', () => ({ getHost: () => null, bindHost: () => {} }));

afterEach(() => setLanguage('en'));

const STUDIO = join(__dirname, '../../../packages/host/studio-seed/plugins/@studio');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f: string) => {
    const p = join(dir, f);
    // i18n/ holds the dictionaries themselves; theme.ts has a t() of its own (a text style).
    if (statSync(p).isDirectory()) return f === 'i18n' ? [] : files(p);
    if (f === 'theme.ts') return [];
    return /\.tsx?$/.test(f) ? [p] : [];
  });
const sources = [
  ...files(STUDIO).map((f) => ({ file: f.slice(STUDIO.length + 1), code: readFileSync(f, 'utf8') })),
  // The demo's words are the Studio's: it says what the plugin's t() tells it to (demo/script.ts).
  { file: 'demo/script.ts', code: readFileSync(join(__dirname, '../src/demo/script.ts'), 'utf8') },
];
// t('…') and tr('…') calls (QuestionCard imports t as tr), with \' escapes undone.
const CALL = /\b(?:t|tr)\(\s*'((?:[^'\\]|\\.)*)'(\s*,\s*\{[^}]*\bcount\b)?/g;
const used = new Map<string, boolean>(); // text -> plural
for (const { code } of sources)
  for (const m of code.matchAll(CALL)) {
    const text = m[1]!.replace(/\\(.)/g, '$1');
    used.set(text, !!m[2] || used.get(text) === true);
  }
// The texts of the commands the phone can list (tShared: they come from @shapeshift/protocol),
// with every command a computer may offer it.
for (const { summary, confirm } of phoneCommands(COMMANDS.filter((c) => 'phone' in c && c.phone).map((c) => c.name)))
  for (const text of [summary, ...(confirm ? [confirm.question, confirm.detail, confirm.yes] : [])]) if (!used.has(text)) used.set(text, false);

it('picks Dutch for any Dutch locale and English for everything else', () => {
  expect(languageOf('nl-NL')).toBe('nl');
  expect(languageOf('nl-BE')).toBe('nl');
  expect(languageOf('nl')).toBe('nl');
  expect(languageOf('en-GB')).toBe('en');
  expect(languageOf('de-DE')).toBe('en');
  expect(languageOf('nn-NO')).toBe('en');
  expect(languageOf('nla-CM')).toBe('en'); // Ngombale, not Dutch
});

it('follows the phone, and formats dates for it', () => {
  setLanguage(null);
  expect(currentLanguage()).toBe(languageOf(deviceLocale()));
  const intl = jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ locale: 'nl-BE' }) } as never);
  setLanguage(null); // read the phone again, in Dutch now
  expect(currentLanguage()).toBe('nl');
  expect(uiLocale()).toBe('nl-BE');
  setLanguage('en');
  expect(uiLocale()).toBe('en');
  intl.mockRestore();
});

it('translates with plurals and placeholders', () => {
  expect(t('Cancel')).toBe('Cancel');
  expect(t('Undoes {{count}} change. Your data stays, and you can come back to “Now” any time.', { count: 1 })).toMatch(/^Undoes 1 change\./);
  expect(t('Undoes {{count}} change. Your data stays, and you can come back to “Now” any time.', { count: 3 })).toMatch(/^Undoes 3 changes\./);
  setLanguage('nl');
  expect(t('Cancel')).toBe('Annuleren');
  expect(t('Brings back {{count}} change. Your data stays.', { count: 1 })).toBe('Brengt 1 verandering terug. Je gegevens blijven.');
  expect(t('Brings back {{count}} change. Your data stays.', { count: 2 })).toBe('Brengt 2 veranderingen terug. Je gegevens blijven.');
  expect(t('Went back to {{title}}. Your data is kept.', { title: t('an empty app') })).toBe('Teruggegaan naar een lege app. Je gegevens zijn bewaard.');
  // A text that is in neither dictionary is shown as it is.
  expect(t('Not a text in either dictionary')).toBe('Not a text in either dictionary');
});

it('only translates literal English texts, so every key can be checked', () => {
  const dynamic = sources.flatMap(({ file, code }) =>
    [...code.matchAll(/\b(?:t|tr)\(\s*(?!['\s)])/g)].map((m) => `${file}: ${code.slice(m.index, m.index + 40)}`),
  );
  expect(dynamic).toEqual([]);
  expect(used.size).toBeGreaterThan(50);
});

it('has a Dutch text for every English text the app uses, and none unused', () => {
  const needed = [...used].flatMap(([text, plural]) => (plural ? [`${text}_one`, `${text}_other`] : [text]));
  expect(needed.filter((k) => !(k in nl))).toEqual([]);
  expect(Object.keys(nl).filter((k) => !needed.includes(k))).toEqual([]);
  // English only needs the plural forms; the singular is the key itself.
  const plurals = [...used].filter(([, p]) => p).map(([text]) => `${text}_other`);
  expect(Object.keys(en).sort()).toEqual(plurals.sort());
});
