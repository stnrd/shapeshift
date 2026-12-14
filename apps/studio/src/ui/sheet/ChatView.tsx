// The Chat tab: what you asked (with any images), what changed (change cards), live progress while
// a change is being made, the agent's questions, plain-language notices when something didn't
// work, suggestions and the input (with the images to send). Typing "/" lists the commands (the
// list is shared with the computer's terminal menu).
import React, { useEffect, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { IMAGE_MAX_COUNT } from '@shapeshift/runtime';
import { allowAi, attachImages, clearOutbox, commandSuggestions, isCommand, needsAiConsent, removeAttachment, sendMessage, stop, type Item, type SentImage, type StudioState } from '../../state';
import { tShared } from '../../i18n';
import { color, radius, space, type } from '../../theme';
import { Markdown } from '../markdown/Markdown';
import { useDraft } from './DraftContext';
import { AgentMessage, AiConsentDialog, ArrowUp, Button, Card, ChangeCard, Chip, Cross, Picture, Plus, ProgressCard, QuestionCard, Spark, Stop } from '../components';

export function ChatView({ s, onPair }: { s: StudioState; onPair: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useDraft();
  const scroll = useRef<ScrollViewInstance>(null);
  // The message waiting for the user's consent (AiConsentDialog), sent when they allow it.
  const [asking, setAsking] = useState<string | null>(null);
  // While the agent waits on its question the input is open: what you type is the answer.
  const waiting = s.progress?.step === 'waiting';
  const busy = !!s.progress && !waiting;
  const connected = s.link === 'connected';
  const attached = s.attachments.length > 0;
  const canSend = isCommand(draft) || (connected && !busy && (draft.trim().length > 0 || attached));
  const canAttach = connected && !busy && s.attachments.length < IMAGE_MAX_COUNT;
  // While the agent works (or waits on its question, with nothing typed) the send button stops it.
  const step = s.progress?.step;
  const canStop = connected && (busy || (waiting && !draft.trim() && !attached)) && step !== 'undoing';
  const stopping = step === 'stopping';

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [s.items, s.progress?.step]);

  const send = (text: string) => {
    const msg = text.trim();
    if ((!msg && !attached) || (busy && !isCommand(msg))) return;
    if (needsAiConsent(msg)) {
      Keyboard.dismiss();
      setAsking(msg);
      return;
    }
    if (sendMessage(msg)) setDraft('');
  };

  // A message the app queued (a starter, the demo's opening) goes out like a typed one.
  const outbox = s.outbox;
  useEffect(() => {
    if (outbox === null || !connected || busy) return;
    clearOutbox();
    send(outbox);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox, connected, busy]);

  // "Not now" keeps the message: in the input when nothing else is typed, to send later.
  const cancel = () => {
    if (asking && !draft.trim()) setDraft(asking);
    setAsking(null);
  };

  const allow = () => {
    const msg = asking;
    setAsking(null);
    allowAi();
    if (msg !== null && sendMessage(msg)) setDraft('');
  };

  const chooseSource = () => {
    const library = () => void attachImages('library');
    const camera = () => void attachImages('camera');
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [t('Cancel'), t('Choose a photo'), t('Take a photo')], cancelButtonIndex: 0 },
        (i) => (i === 1 ? library() : i === 2 ? camera() : undefined),
      );
    } else {
      Alert.alert(t('Add an image'), undefined, [
        { text: t('Choose a photo'), onPress: library },
        { text: t('Take a photo'), onPress: camera },
        { text: t('Cancel'), style: 'cancel' },
      ]);
    }
  };

  // "/" lists the commands matching what's typed, above the input.
  const matches = commandSuggestions(draft, s.hostCommands);
  // A command that takes nothing runs at once; otherwise the name goes in the input, for its arguments.
  const pick = (c: { name: string; args?: string }) => (c.args ? setDraft(`/${c.name} `) : send(`/${c.name}`));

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
        {matches.length ? (
          <View style={styles.commands} testID="chat-commands">
            {matches.map((c) => (
              <Pressable key={c.name} onPress={() => pick(c)} style={({ pressed }) => [styles.command, pressed && styles.commandPressed]} testID={`chat-command-${c.name}`}>
                <Text style={[type.smallStrong, styles.commandName]}>
                  /{c.name}
                  {c.args ? <Text style={[type.small, styles.commandArgs]}> {c.args}</Text> : null}
                </Text>
                <Text style={[type.small, styles.commandLabel]}>{tShared(c.summary)}</Text>
              </Pressable>
            ))}
          </View>
        ) : suggestions.length && !s.progress ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
            {suggestions.map((text) => (
              <Chip key={text} label={text} icon={<Spark size={11} />} onPress={() => send(text)} />
            ))}
          </ScrollView>
        ) : null}
        {attached ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pendingRow} keyboardShouldPersistTaps="handled">
            {s.attachments.map((a) => (
              <View key={a.id} style={styles.pending}>
                <Image source={{ uri: a.uri }} style={styles.pendingImage} accessibilityIgnoresInvertColors />
                <Pressable
                  onPress={() => removeAttachment(a.id)}
                  hitSlop={8}
                  style={styles.remove}
                  accessibilityLabel={t('Remove image')}
                  testID="chat-remove-image">
                  <Cross size={8} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View style={styles.input}>
          <Pressable
            onPress={chooseSource}
            disabled={!canAttach}
            style={[styles.attach, !canAttach && styles.attachOff]}
            accessibilityLabel={t('Add an image')}
            testID="chat-attach">
            <Plus size={16} color={color.ink} />
          </Pressable>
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
      {asking !== null ? <AiConsentDialog onCancel={cancel} onAllow={allow} /> : null}
    </View>
  );
}

function ChatItem({ item, s, onRetry }: { item: Item; s: StudioState; onRetry: (text: string) => void }) {
  const { t } = useTranslation();
  switch (item.kind) {
    case 'user':
      return (
        <Animated.View entering={FadeInDown.duration(220)} style={styles.meColumn}>
          {item.images?.length ? (
            <View style={styles.meImages}>
              {item.images.map((img) => (
                <SentPicture key={img.id} image={img} />
              ))}
            </View>
          ) : null}
          {item.text ? (
            <View style={styles.me}>
              <Text style={[type.body, styles.meText]}>{item.text}</Text>
            </View>
          ) : null}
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
    case 'output':
      // As the terminal prints it: fixed-width, scrolls sideways when a line is too wide.
      return (
        <AgentMessage>
          <Text style={type.label}>/{item.command}</Text>
          <Markdown text={'```\n' + item.text.replace(/^\s*\n|\s+$/g, '') + '\n```'} />
        </AgentMessage>
      );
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

/** An image in a sent message; a placeholder when this phone doesn't have it (sent elsewhere, or before a restart). */
function SentPicture({ image }: { image: SentImage }) {
  const { t } = useTranslation();
  // Wide pictures keep their shape, up to a square; tall ones (phone screenshots) up to 4:3 high.
  const ratio = image.width && image.height ? Math.min(Math.max(image.width / image.height, 0.6), 1.6) : 0.75;
  if (!image.uri)
    return (
      <View style={[styles.sentImage, styles.missing, { aspectRatio: ratio }]} accessibilityLabel={t('Image')}>
        <Picture />
      </View>
    );
  return <Image source={{ uri: image.uri }} style={[styles.sentImage, { aspectRatio: ratio }]} accessibilityLabel={t('Image')} accessibilityIgnoresInvertColors />;
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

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
  meColumn: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '82%', gap: 4 },
  meImages: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 },
  sentImage: { width: 150, borderRadius: 14, backgroundColor: color.raised },
  missing: { alignItems: 'center', justifyContent: 'center' },
  me: {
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
  commands: { backgroundColor: color.raised, borderRadius: radius.card, paddingVertical: space.xs, overflow: 'hidden' },
  command: { paddingHorizontal: space.md, paddingVertical: 7, gap: 1 },
  commandPressed: { backgroundColor: color.line },
  commandName: { color: color.ink, fontFamily: mono },
  commandArgs: { color: color.muted, fontFamily: mono },
  commandLabel: { color: color.muted },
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
  attach: { width: 30, height: 30, borderRadius: 15, backgroundColor: color.line, alignItems: 'center', justifyContent: 'center', marginLeft: -9 },
  attachOff: { opacity: 0.4 },
  // Room above and on the right for the remove buttons, which stick out of the thumbnails.
  pendingRow: { gap: space.sm, paddingTop: 6, paddingRight: 6 },
  pending: { width: 56, height: 56 },
  pendingImage: { width: 56, height: 56, borderRadius: 12, backgroundColor: color.raised },
  remove: {
    position: 'absolute',
    top: -5,
    right: -5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: color.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendOff: { backgroundColor: color.line },
});
