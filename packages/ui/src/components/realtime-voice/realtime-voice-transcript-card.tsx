import AudioLinesIcon from '@cherrystudio/app-icons/icons/audio-lines';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { BackgroundPressExclusion } from '../background-press';
import { BottomSheet } from '../bottom-sheet';
import { Button } from '../button';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import type {
  RealtimeVoiceTranscriptCardProps,
  RealtimeVoiceTranscriptTurn,
} from './realtime-voice.types';

type GroupedTurns = {
  role: RealtimeVoiceTranscriptTurn['role'];
  items: RealtimeVoiceTranscriptTurn[];
};

function groupTurns(turns: readonly RealtimeVoiceTranscriptTurn[]): GroupedTurns[] {
  const groups: GroupedTurns[] = [];
  for (const turn of turns) {
    const previous = groups.at(-1);
    if (previous && previous.role === turn.role) {
      previous.items.push(turn);
    } else {
      groups.push({ role: turn.role, items: [turn] });
    }
  }
  return groups;
}

export function RealtimeVoiceTranscriptCard({
  title,
  metadata,
  preview,
  turns,
  labels,
  onCopy,
}: RealtimeVoiceTranscriptCardProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const groups = useMemo(() => groupTurns(turns), [turns]);

  const handleCopy = () => {
    if (!onCopy) return;
    const text = turns
      .map((turn) => {
        const speaker = turn.role === 'user' ? labels.userSpeaker : labels.assistantSpeaker;
        return `${speaker}: ${turn.text}`;
      })
      .join('\n\n');
    onCopy(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <BackgroundPressExclusion>
        <TactilePressable
          accessibilityLabel={labels.open}
          accessibilityRole="button"
          className="w-full"
          contentClassName="gap-2 overflow-hidden rounded-2xl border-continuous border border-border bg-card p-3.5"
          onPress={() => {
            haptics.light();
            setOpen(true);
          }}
          testID="voice-transcript-card"
        >
          <View className="flex-row items-center gap-3">
            <View className="size-9 shrink-0 items-center justify-center rounded-xl bg-secondary">
              <Glyph icon={AudioLinesIcon} size="inline" tone="default" />
            </View>
            <View className="min-w-0 flex-1">
              <Typography.Compact emphasis="medium" numberOfLines={1}>
                {title}
              </Typography.Compact>
              {metadata ? (
                <Typography.Caption numberOfLines={1} tone="muted">
                  {metadata}
                </Typography.Caption>
              ) : null}
            </View>
            <Glyph icon={ChevronRightIcon} size="inline" tone="subtle" fixed />
          </View>
          {preview ? (
            <Typography.Caption numberOfLines={2} tone="muted">
              {preview}
            </Typography.Caption>
          ) : null}
        </TactilePressable>
      </BackgroundPressExclusion>

      <BottomSheet
        headerAction={
          onCopy ? (
            <Button
              accessibilityLabel={copied ? labels.copied : labels.copy}
              haptic="light"
              icon={
                copied ? (
                  <CheckIcon className="text-foreground" size={16} />
                ) : (
                  <CopyIcon className="text-foreground" size={16} />
                )
              }
              onPress={handleCopy}
              shape="pill"
              size="xs"
              testID="voice-transcript-copy"
              variant="ghost"
            />
          ) : undefined
        }
        onClose={() => setOpen(false)}
        open={open}
        size="large"
        testID="voice-transcript-sheet"
        title={labels.sheetTitle}
      >
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-5 pt-2 pb-8">
          {metadata ? <Typography.Caption tone="muted">{metadata}</Typography.Caption> : null}
          {groups.map((group) =>
            group.role === 'user' ? (
              <View key={`u-${group.items[0]!.id}`} className="items-end gap-1.5">
                <Typography.Caption emphasis="medium" tone="muted">
                  {labels.userSpeaker}
                </Typography.Caption>
                <View className="max-w-4/5 gap-1.5 rounded-2xl bg-secondary px-3.5 py-2.5">
                  {group.items.map((item) => (
                    <Typography.Body key={item.id}>{item.text}</Typography.Body>
                  ))}
                </View>
              </View>
            ) : (
              <View key={`a-${group.items[0]!.id}`} className="items-start gap-1.5">
                <Inline gap="tight">
                  <View className="size-1.5 rounded-full bg-primary" />
                  <Typography.Caption emphasis="medium" tone="muted">
                    {labels.assistantSpeaker}
                  </Typography.Caption>
                </Inline>
                <View className="w-full gap-2 pl-3">
                  {group.items.map((item) => (
                    <View key={item.id} className="gap-1">
                      <Typography.Body>{item.text}</Typography.Body>
                      {item.interrupted ? (
                        <Typography.Caption tone="subtle">{labels.interrupted}</Typography.Caption>
                      ) : null}
                    </View>
                  ))}
                </View>
              </View>
            ),
          )}
        </ScrollView>
      </BottomSheet>
    </>
  );
}
