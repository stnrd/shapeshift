/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { COMMANDS } from '@shapeshift/runtime';
import { currentLanguage, languageOf, setLanguage, t, uiLocale } from '../src/i18n';
import { en } from '../src/i18n/en';
import { nl } from '../src/i18n/nl';
import { phoneCommands } from '../src/state/actions';

afterEach(() => setLanguage('en'));

// Every source file the user's texts live in: the chrome's, and the kernel's (the demo's prompts
// and replies are words the user sees too).
const SRC = join(__dirname, '../src');
const KERNEL = join(__dirname, '../../../apps/studio/src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f: string) => {
    const p = join(dir, f);
    // theme/ has its own t(), a text-style helper.
    if (statSync(p).isDirectory()) return f === 'i18n' || f === 'theme' ? [] : files(p);
    // *.generated.ts is compiled plugin code (demo/build.mjs), not the Studio's own texts.
    return /\.tsx?$/.test(f) && !f.endsWith('.generated.ts') ? [p] : [];
  });
const sources = [
  ...files(SRC).map((f) => ({ file: f.slice(SRC.length + 1), code: readFileSync(f, 'utf8') })),
  ...files(KERNEL).map((f) => ({ file: f.slice(KERNEL.length + 1), code: readFileSync(f, 'utf8') })),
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

it('formats dates for the phone locale, unless the UI fell back to another language', () => {
  const intl = jest.spyOn(Intl, 'DateTimeFormat').mockReturnValue({ resolvedOptions: () => ({ locale: 'nl-BE' }) } as never);
  setLanguage('nl');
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
  expect(currentLanguage()).toBe('nl');
  expect(t('Cancel')).toBe('Annuleren');
  expect(t('Brings back {{count}} change. Your data stays.', { count: 1 })).toBe('Brengt 1 verandering terug. Je gegevens blijven.');
  expect(t('Brings back {{count}} change. Your data stays.', { count: 2 })).toBe('Brengt 2 veranderingen terug. Je gegevens blijven.');
  expect(t('Went back to {{title}}. Your data is kept.', { title: t('an empty app') })).toBe('Teruggegaan naar een lege app. Je gegevens zijn bewaard.');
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
