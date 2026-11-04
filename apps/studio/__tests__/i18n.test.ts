import i18n, { languageOf } from '../src/i18n';

afterEach(() => i18n.changeLanguage('en'));

it('picks Dutch for any Dutch locale and English for everything else', () => {
  expect(languageOf('nl-NL')).toBe('nl');
  expect(languageOf('nl-BE')).toBe('nl');
  expect(languageOf('nl')).toBe('nl');
  expect(languageOf('en-GB')).toBe('en');
  expect(languageOf('de-DE')).toBe('en');
  expect(languageOf('nn-NO')).toBe('en');
});

it('translates with plurals and placeholders', async () => {
  expect(i18n.t('checkpoints.undoes', { count: 1 })).toMatch(/^Undoes 1 change\./);
  expect(i18n.t('checkpoints.undoes', { count: 3 })).toMatch(/^Undoes 3 changes\./);
  await i18n.changeLanguage('nl');
  expect(i18n.t('checkpoints.bringsBack', { count: 1 })).toBe('Brengt 1 verandering terug. Je gegevens blijven.');
  expect(i18n.t('checkpoints.bringsBack', { count: 2 })).toBe('Brengt 2 veranderingen terug. Je gegevens blijven.');
  expect(i18n.t('notice.wentBack', { title: i18n.t('notice.emptyApp') })).toBe('Teruggegaan naar een lege app. Je gegevens zijn bewaard.');
});
