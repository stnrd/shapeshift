// A pairing link that was opened outside the Studio (a web page, a message).
import { Alert } from 'react-native';
import type { PairLink } from '@shapeshift/runtime';
import { t } from './i18n';
import { getHost } from './link';
import { getState } from './store';

/**
 * Whoever made the link decides what runs in this app from then on, so it only replaces a computer
 * after the user agrees. Not asked when nothing is lost: not paired, only the demo, the same
 * computer, or the user is on the pairing screen. A scanned code doesn't come through here:
 * scanning one is the user's own doing.
 */
export function openPairLink({ url, token }: PairLink) {
  const host = getHost();
  if (!host) return;
  const s = getState();
  const go = () => host.pair(url, token);
  const demo = s.url === host.state.demoUrl;
  if (!s.paired || s.pairing || !s.url || demo || s.url === url) {
    go();
    return;
  }
  Alert.alert(
    t('Pair with another computer?'),
    t('This phone is paired with {{current}}. This link connects it to {{next}} instead, which then decides what runs in this app. Only continue if you trust where the link came from.', { current: s.url, next: url }),
    [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Pair'), style: 'destructive', onPress: go },
    ],
  );
}
