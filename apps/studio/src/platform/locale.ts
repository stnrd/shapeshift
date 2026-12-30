// The phone's locale, as a BCP 47 tag ("nl-NL"): read from Intl, which Hermes has. The Studio plugin
// has its own copy for its texts (it cannot import this file); the kernel needs it for `hello`, so
// the computer knows what language to answer in.
export function deviceLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    return 'en';
  }
}
