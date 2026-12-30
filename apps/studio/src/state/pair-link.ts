import { Alert } from 'react-native';
import { isDemoUrl } from '../demo';
import { t } from '../i18n';
import type { PairLink } from '../platform/deeplink';
import { startStudio } from './connection';
import { pair } from './presentation';
import { getState } from './store';

/**
 * A pairing link that was opened outside the Studio (a web page, a message). Whoever made it decides
 * what runs in this app from then on, so it only replaces a computer after the user agrees. Not
 * asked when nothing is lost: not paired, only the demo, the same computer, or the user is on the
 * pairing screen. A scanned code doesn't come through here: scanning one is the user's own doing.
 */
export async function openPairLink({ url, token }: PairLink) {
  await startStudio(); // it knows whether this phone is paired
  const s = getState();
  const go = () => void pair(url, token);
  if (!s.paired || s.pairing || !s.url || s.url === url || isDemoUrl(s.url)) return go();
  Alert.alert(
    t('Pair with another computer?'),
    t('This phone is paired with {{current}}. This link connects it to {{next}} instead, which then decides what runs in this app. Only continue if you trust where the link came from.', { current: s.url, next: url }),
    [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Pair'), style: 'destructive', onPress: go },
    ],
  );
}
