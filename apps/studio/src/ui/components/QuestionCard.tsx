import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import type { QuestionField, QuestionValue } from '@shapeshift/runtime';
import { t as tr } from '../../i18n';
import { useTranslation } from 'react-i18next';
import { answerQuestion, type Item } from '../../state';
import { color, radius, space, type } from '../../theme';
import { AgentMessage } from './AgentMessage';
import { Button } from './Button';
import { Card } from './Card';

type QuestionItem = Extract<Item, { kind: 'question' }>;

const optionsOf = (f: QuestionField) =>
  f.type === 'boolean'
    ? [
        { value: 'true', label: tr('common.yes') },
        { value: 'false', label: tr('common.no') },
      ]
    : (f.options ?? []);
const isPick = (f: QuestionField) => (f.type === 'string' || f.type === 'boolean') && optionsOf(f).length > 0;

/** What a field's raw input becomes in the answer. */
function valueOf(f: QuestionField, raw: string | string[] | undefined): QuestionValue | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) return raw.length ? raw : undefined;
  if (!raw.trim()) return undefined;
  if (f.type === 'boolean') return raw === 'true';
  if (f.type === 'number' || f.type === 'integer') return Number.isFinite(Number(raw)) ? Number(raw) : undefined;
  return raw.trim();
}

/**
 * The agent's question, in the chat. One question with options: tap one and it's sent. Several
 * questions, or several picks: choose, then Send. Free text goes in the chat input (one question)
 * or a field in the card (several).
 */
export function QuestionCard({ item }: { item: QuestionItem }) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState<Record<string, string | string[]>>({});
  const open = item.state === 'open';
  const fields = item.fields;
  const single = fields.length === 1 ? fields[0]! : null;
  const tapToSend = !!single && isPick(single);

  const answer: Record<string, QuestionValue> = {};
  for (const f of fields) {
    const v = valueOf(f, raw[f.key]);
    if (v !== undefined) answer[f.key] = v;
  }
  const complete = fields.every((f) => f.required === false || answer[f.key] !== undefined);

  const pick = (f: QuestionField, value: string) => {
    if (!open) return;
    if (tapToSend) {
      setRaw({ [f.key]: value });
      answerQuestion(item.questionId, { [f.key]: valueOf(f, value)! });
      return;
    }
    if (f.type === 'multiselect') {
      const cur = (raw[f.key] as string[] | undefined) ?? [];
      setRaw({ ...raw, [f.key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] });
    } else setRaw({ ...raw, [f.key]: value });
  };

  return (
    <AgentMessage>
      <Animated.View entering={FadeInDown.duration(220)}>
        <Card style={!open && styles.done}>
          {fields.map((f) => {
            const chosen = raw[f.key];
            const isChosen = (v: string) => (Array.isArray(chosen) ? chosen.includes(v) : chosen === v);
            const options = optionsOf(f);
            const freeText = !options.length || (f.custom && !single);
            return (
              <View key={f.key} style={styles.field}>
                {f.description ? <Text style={type.body}>{f.description}</Text> : null}
                {f.title && (!f.description || fields.length > 1) ? (
                  <Text style={f.description ? type.caption : type.body}>{f.title}</Text>
                ) : null}
                {options.length ? (
                  <View style={styles.options}>
                    {options.map((o) => (
                      <Pressable
                        key={o.value}
                        disabled={!open}
                        onPress={() => pick(f, o.value)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isChosen(o.value), disabled: !open }}
                        testID={`question-option-${f.key}-${o.value}`}
                        style={({ pressed }) => [styles.option, isChosen(o.value) && styles.chosen, pressed && styles.pressed]}>
                        <Text style={[type.smallStrong, isChosen(o.value) ? styles.chosenText : styles.optionText]}>{o.label}</Text>
                        {o.description ? (
                          <Text style={[type.caption, isChosen(o.value) && styles.chosenText]} numberOfLines={2}>
                            {o.description}
                          </Text>
                        ) : null}
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {freeText && !single && open ? (
                  <TextInput
                    style={[type.body, styles.input]}
                    value={typeof chosen === 'string' && !options.some((o) => o.value === chosen) ? chosen : ''}
                    onChangeText={(t) => setRaw({ ...raw, [f.key]: t })}
                    placeholder={f.placeholder ?? (options.length ? t('question.orOwn') : t('question.yourAnswer'))}
                    placeholderTextColor={color.muted}
                    keyboardType={f.type === 'number' || f.type === 'integer' ? 'numeric' : 'default'}
                  />
                ) : null}
              </View>
            );
          })}
          {open && single && (single.custom || !optionsOf(single).length) ? (
            <Text style={type.caption}>{optionsOf(single).length ? t('question.orOwnBelow') : t('question.answerBelow')}</Text>
          ) : null}
          {open && !tapToSend && (fields.length > 1 || single?.type === 'multiselect') ? (
            <View style={styles.row}>
              <Button label={t('common.send')} variant="primary" disabled={!complete} onPress={() => answerQuestion(item.questionId, answer)} testID="question-send" />
            </View>
          ) : null}
        </Card>
      </Animated.View>
    </AgentMessage>
  );
}

const styles = StyleSheet.create({
  done: { opacity: 0.6 },
  field: { gap: space.sm },
  options: { gap: 6 },
  option: { borderRadius: radius.control, borderWidth: 1.5, borderColor: color.line, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
  optionText: { color: color.accent },
  chosen: { backgroundColor: color.accent, borderColor: color.accent },
  chosenText: { color: color.onAccent },
  pressed: { opacity: 0.7 },
  input: { backgroundColor: color.bg, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm },
  row: { flexDirection: 'row', justifyContent: 'flex-end' },
});
