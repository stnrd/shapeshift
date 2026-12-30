// The Welcome screen's text for a phone the computer refused.
import { olderSide, PROTOCOL, type Reject } from '@shapeshift/runtime';
import type { t as translate } from './i18n';

// Why the computer refused this phone, in words; unknown reasons get the generic text.
export function rejectedText(t: typeof translate, { reason, supported }: Reject) {
  switch (reason) {
    case 'auth':
      return t('Your computer didn’t accept this phone. The code may be used or expired. Get a new code with `2` (pair) in the menu on your computer.');
    case 'fingerprint':
      return t('This Shapeshift app doesn’t match the project on your computer. Update one of them.');
    case 'protocol':
      // The host lists the versions it speaks, so the phone can say which side is older.
      if (!Array.isArray(supported) || !supported.every((v) => typeof v === 'number')) return t('This Shapeshift app and your computer speak different versions. Update one of them.');
      return olderSide(PROTOCOL, supported) === 'host'
        ? t('Shapeshift on your computer is older than this app. Update it on your computer.')
        : t('This Shapeshift app is older than Shapeshift on your computer. Update the app.');
    default:
      return t('Your computer didn’t accept this phone.');
  }
}
