// English is the source language and its text is the key: t('Cancel') shows "Cancel" as is, so
// only plurals need an entry here. A plural's key is its singular text; i18next picks `_other`
// by `count`. Every key used in the app must also be in nl.ts (__tests__/i18n.test.ts checks).
export const en: Record<string, string> = {
  'Undoes {{count}} change. Your data stays, and you can come back to “Now” any time._other': 'Undoes {{count}} changes. Your data stays, and you can come back to “Now” any time.',
  'Brings back {{count}} change. Your data stays._other': 'Brings back {{count}} changes. Your data stays.',
};
