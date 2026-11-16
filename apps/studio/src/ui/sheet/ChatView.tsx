// The Chat tab: what you asked, what changed (change cards), live progress while a change is
// being made, the agent's questions, plain-language notices when something didn't work,
// suggestions and the input.
import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { isCommand, sendMessage, stop, type Item, type StudioState } from '../../state';
import { color, radius, space, type } from '../../theme';
import { Markdown } from '../markdown/Markdown';
import { useDraft } from './DraftContext';
import { AgentMessage, ArrowUp, Button, Card, ChangeCard, Chip, ProgressCard, QuestionCard, Spark, Stop } from '../components';

export function ChatView({ s, onPair }: { s: StudioState; onPair: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useDraft();
  const scroll = useRef<ScrollViewInstance>(null);
  // While the agent waits on its question the input is open: what you type is the answer.
  const waiting = s.progress?.step === 'waiting';
  const busy = !!s.progress && !waiting;
  const connected = s.link === 'connected';
  const canSend = (isCommand(draft) || (connected && !busy)) && draft.trim().length > 0;
  // While the agent works (or waits on its question, with nothing typed) the send button stops it.
  const step = s.progress?.step;
  const canStop = connected && (busy || (waiting && !draft.trim())) && step !== 'undoing';
  const stopping = step === 'stopping';

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [s.items, s.progress?.step]);

  const send = (text: string) => {
    const msg = text.trim();
    if (!msg || (busy && !isCommand(msg))) return;
    if (sendMessage(msg)) setDraft('');
  };

  const suggestions = s.items.length === 0 ? [t('Change the colours'), t('Add a new screen'), t('Make the text bigger')] : s.suggestions;
  // Progress goes right under the message being worked on, above the agent's streamed reply.
  const progressAfter = s.progress && s.progress.step !== 'undoing' ? s.items.map((i) => i.kind).lastIndexOf('user') : -1;
  const progressCard = s.progress && !waiting ? <ProgressCard progress={s.progress} /> : null;

  return (
    <View style={styles.root}>
      {!connected ? (
        <Pressable onPress={onPair} style={styles.banner}>
          <ActivityIndicator size="small" color={color.warn} />
          <Text style={[type.small, styles.bannerText]}>
            {s.everConnected ? t('Reconnecting to your computer…') : t('Connecting to your computer…')}
          </Text>
          <Text style={[type.smallStrong, styles.pairAgain]}>{t('Pair again')}</Text>
        </Pressable>
      ) : null}

      <ScrollView ref={scroll} style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
        {s.items.length === 0 && !busy ? (
          <View style={styles.empty}>
            <Text style={type.title}>{t('Ask for any change')}</Text>
            <Text style={[type.small, styles.center]}>{t('Describe it in your own words. Your app keeps working while I make it.')}</Text>
          </View>
        ) : (
          <Text style={[type.label, styles.day]}>{t('Today')}</Text>
        )}
        {s.items.map((item, i) => (
          <React.Fragment key={item.id}>
            <ChatItem item={item} s={s} onRetry={(text) => send(t('That didn’t work. Try a simpler version of: {{text}}', { text }))} />
            {i === progressAfter ? progressCard : null}
          </React.Fragment>
        ))}
        {progressAfter < 0 ? progressCard : null}
      </ScrollView>

      <View style={styles.foot}>
        {suggestions.length && !s.progress ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
            {suggestions.map((text) => (
              <Chip key={text} label={text} icon={<Spark size={11} />} onPress={() => send(text)} />
            ))}
          </ScrollView>
        ) : null}
        <View style={styles.input}>
          <TextInput
            style={[type.body, styles.field]}
            value={draft}
            onChangeText={setDraft}
            placeholder={busy ? t('Working on your change…') : waiting ? t('Type your answer…') : t('Ask for a change…')}
            placeholderTextColor={color.muted}
            multiline
            editable={!busy}
            testID="chat-input"
          />
          {canStop ? (
            <Pressable
              onPress={stop}
              disabled={stopping}
              style={[styles.send, stopping && styles.sendOff]}
              accessibilityLabel={t('Stop')}
              testID="chat-stop">
              <Stop size={11} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => send(draft)}
              disabled={!canSend}
              style={[styles.send, !canSend && styles.sendOff]}
              accessibilityLabel={t('Send')}
              testID="chat-send">
              <ArrowUp size={15} />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

function ChatItem({ item, s, onRetry }: { item: Item; s: StudioState; onRetry: (text: string) => void }) {
  const { t } = useTranslation();
  switch (item.kind) {
    case 'user':
      return (
        <Animated.View entering={FadeInDown.duration(220)} style={styles.me}>
          <Text style={[type.body, styles.meText]}>{item.text}</Text>
        </Animated.View>
      );
    case 'reply':
      return (
        <AgentMessage>
          <Markdown text={item.text} />
        </AgentMessage>
      );
    case 'change':
      return <ChangeCard item={item} s={s} />;
    case 'question':
      return <QuestionCard item={item} />;
    case 'notice':
      if (item.tone === 'info')
        return (
          <Animated.View entering={FadeIn} style={styles.info}>
            <Text style={[type.small, styles.center]}>{item.text}</Text>
          </Animated.View>
        );
      return (
        <AgentMessage>
          <Card tone="warn">
            <Markdown text={item.text} />
            {item.retry ? (
              <View style={styles.row}>
                <Button label={t('Try simpler')} variant="primary" onPress={() => onRetry(item.retry!)} disabled={!!s.progress} />
              </View>
            ) : null}
          </Card>
        </AgentMessage>
      );
  }
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control,
    backgroundColor: '#FBF1DC',
  },
  bannerText: { flex: 1, color: color.ink },
  pairAgain: { color: color.accent },
  list: { flex: 1 },
  listContent: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.md, flexGrow: 1, justifyContent: 'flex-end' },
  empty: { alignItems: 'center', gap: space.xs, paddingHorizontal: space.xl, paddingBottom: space.lg },
  day: { alignSelf: 'center' },
  me: {
    alignSelf: 'flex-end',
    maxWidth: '82%',
    backgroundColor: color.accent,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 18,
    borderBottomRightRadius: 6,
  },
  meText: { color: color.onAccent },
  info: { alignSelf: 'center', paddingHorizontal: space.lg },
  foot: { paddingHorizontal: space.md, paddingTop: space.xs, gap: space.sm },
  chips: { gap: 6 },
  input: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    backgroundColor: color.raised,
    borderRadius: 22,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
  },
  field: { flex: 1, maxHeight: 110, paddingTop: 6, paddingBottom: 6 },
  send: { width: 30, height: 30, borderRadius: 15, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: color.line },
});
