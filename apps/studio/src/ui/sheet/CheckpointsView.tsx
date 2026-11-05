// The Checkpoints tab: every change as a checkpoint with a one-line summary, newest first, and
// the empty app at the bottom. Tap one to go back (or forward) to it in one step. Going back
// keeps the user's data and the later checkpoints, so it can always be undone. Start fresh
// goes back to an empty app, also without losing anything.
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { canGoTo, canStartFresh, goTo, startFresh, ROOT_ID, type StudioState } from '../../state';
import { color, radius, shadow, space, type } from '../../theme';
import { Button, Pill, StartFreshDialog } from '../components';
import { when } from '../format';

interface Row {
  id: string;
  title: string;
  summary: string;
  at: number | null;
  skipped: boolean;
  order: number; // 0 = the empty app, 1 = the first change, …
}

export function CheckpointsView({ s }: { s: StudioState }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmFresh, setConfirmFresh] = useState(false);

  const rows: Row[] = useMemo(
    () =>
      [
        { id: ROOT_ID, title: t('Empty app'), summary: t('Where you started'), at: null, skipped: false, order: 0 },
        ...s.checkpoints.map((c, i) => ({ id: c.id, title: c.title, summary: c.summary ?? '', at: c.at, skipped: !!c.skipped, order: i + 1 })),
      ].reverse(),
    [s.checkpoints, t],
  );
  const currentId = s.currentId ?? (s.checkpoints.length ? null : ROOT_ID);
  const orderOf = (id: string | null) => rows.find((r) => r.id === id)?.order ?? -1;
  const cur = orderOf(currentId);
  const sel = selected ? orderOf(selected) : -1;
  const goingBack = selected !== null && sel < cur;
  const allowed = selected !== null && canGoTo(selected);

  if (!s.checkpoints.length) {
    return (
      <View style={styles.empty}>
        <Text style={type.title}>{t('No checkpoints yet')}</Text>
        <Text style={[type.small, styles.center]}>{t('Every change you make shows up here, so you can always go back to it.')}</Text>
      </View>
    );
  }

  const confirm = () => {
    if (!selected) return;
    goTo(selected);
    setSelected(null);
  };

  return (
    <View style={styles.root}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.list}>
        {rows.map((r, i) => {
          const isNow = r.id === currentId;
          const isSel = r.id === selected;
          // Previewing a go-back: what it undoes is struck through.
          const willUndo = goingBack && r.order > sel && r.order <= cur;
          const ahead = !selected && r.order > cur; // undone earlier, can be brought back
          return (
            <Pressable
              key={r.id}
              onPress={() => setSelected(isNow || isSel ? null : r.id)}
              style={styles.row}
              accessibilityRole="button"
              accessibilityState={{ selected: isSel }}>
              <View style={styles.rail}>
                <View style={[styles.node, isNow && !selected && styles.nodeNow, isSel && styles.nodeSel]} />
                {i < rows.length - 1 ? <View style={styles.line} /> : null}
              </View>
              <View style={[styles.body, isSel && styles.bodySel, (willUndo || ahead || r.skipped) && styles.dim]}>
                <View style={styles.titleRow}>
                  <Text style={[type.smallStrong, styles.flex, willUndo && styles.struck]} numberOfLines={2}>
                    {r.title}
                  </Text>
                  {isNow ? <Pill label={t('Now')} ghost={!!selected} /> : null}
                  {isSel ? <Pill label={goingBack ? t('Back to here') : t('Go to here')} /> : null}
                  {r.skipped && !isSel && !isNow ? <Pill label={t('Skipped')} ghost /> : null}
                </View>
                {r.summary ? <Text style={type.caption}>{r.summary}</Text> : null}
                {r.at ? <Text style={[type.caption, styles.time]}>{when(r.at)}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.foot}>
        {selected ? (
          <>
            <Text style={[type.caption, styles.center]}>
              {!allowed
                ? s.link !== 'connected'
                  ? t('Connect to your computer to go to a checkpoint.')
                  : s.progress
                    ? t('Wait until the current change is done.')
                    : t('This needs the newer Shapeshift on your computer. For now you can undo the latest change.')
                : goingBack
                  ? t('Undoes {{count}} change. Your data stays, and you can come back to “Now” any time.', { count: cur - sel })
                  : t('Brings back {{count}} change. Your data stays.', { count: sel - cur })}
            </Text>
            <View style={styles.buttons}>
              <Button label={t('Cancel')} onPress={() => setSelected(null)} style={styles.flex} />
              <Button label={goingBack ? t('Go back here') : t('Go to here')} variant="primary" onPress={confirm} disabled={!allowed} style={styles.flex} />
            </View>
          </>
        ) : (
          <>
            <Button label={t('Start fresh')} wide onPress={() => setConfirmFresh(true)} disabled={!canStartFresh()} />
            <Text style={[type.caption, styles.center]}>
              {!canStartFresh()
                ? t('Tap a checkpoint to go back to it. Start fresh needs the newer Shapeshift on your computer.')
                : t('Tap a checkpoint to go back to it.')}
            </Text>
          </>
        )}
      </View>

      {confirmFresh ? (
        <StartFreshDialog
          onCancel={() => setConfirmFresh(false)}
          onConfirm={() => {
            setConfirmFresh(false);
            startFresh();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingHorizontal: space.xxl },
  list: { paddingHorizontal: space.md, paddingTop: space.xs, paddingBottom: space.md },
  row: { flexDirection: 'row', gap: space.sm },
  rail: { width: 18, alignItems: 'center' },
  node: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    borderColor: color.muted,
    backgroundColor: color.bg,
    marginTop: 9,
    zIndex: 1,
  },
  nodeNow: {
    backgroundColor: color.accent,
    borderColor: color.accent,
    shadowColor: color.accent,
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
  nodeSel: { borderColor: color.accent, backgroundColor: '#FFFFFF' },
  line: { position: 'absolute', top: 21, bottom: -4, width: 2, backgroundColor: color.line },
  body: { flex: 1, paddingHorizontal: space.sm, paddingTop: 5, paddingBottom: space.md, borderRadius: radius.control, gap: 1 },
  bodySel: {
    backgroundColor: color.raised,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    marginBottom: space.sm,
    borderWidth: 2,
    borderColor: color.accent,
    ...shadow.subtle,
  },
  dim: { opacity: 0.45 },
  struck: { textDecorationLine: 'line-through' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  time: { fontVariant: ['tabular-nums'] },
  foot: { paddingHorizontal: space.md, paddingTop: space.sm, gap: space.sm },
  buttons: { flexDirection: 'row', gap: space.sm },
});
