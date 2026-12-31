import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { type ReactNode, useEffect } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { CONTENT_WIDTH_CLASSES } from '../../../layout/content-width';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { fadeFastEnter, rowLayoutTransition } from '../../../motion/presets';
import { ambientMotion, easing } from '../../../motion/tokens';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import { AgentCreationHero } from '../agent-creation-hero';

const spinnerTiming = { duration: ambientMotion.pulseDuration, easing: easing.linear };

function StepSpinner({ reducedMotion }: { reducedMotion: boolean }) {
  const rotation = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(rotation);
      rotation.set(0);
      return;
    }

    rotation.set(withRepeat(withTiming(360, spinnerTiming), -1, false));
    return () => {
      cancelAnimation(rotation);
    };
  }, [reducedMotion, rotation]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <Animated.View
      aria-hidden
      className="size-4 rounded-full border-2 border-border border-t-foreground"
      style={animatedStyle}
    />
  );
}

function WorkingStepRow({
  aside,
  children,
  done,
  label,
  reducedMotion,
}: {
  aside?: string;
  children?: ReactNode;
  done: boolean;
  label: string;
  reducedMotion: boolean;
}) {
  return (
    <Animated.View
      entering={reducedMotion ? undefined : fadeFastEnter}
      layout={reducedMotion ? undefined : rowLayoutTransition}
      className="gap-2"
    >
      <View className="flex-row items-center gap-2.5">
        <View className="size-5 items-center justify-center">
          {done ? (
            <Glyph icon={CheckIcon} size="inline" tone="success" />
          ) : (
            <StepSpinner reducedMotion={reducedMotion} />
          )}
        </View>
        <Typography.Compact
          emphasis={done ? undefined : 'medium'}
          fit="remaining"
          tone={done ? 'muted' : 'primary'}
        >
          {label}
        </Typography.Compact>
        {aside ? (
          <Typography.Compact format="numeric" tone="muted">
            {aside}
          </Typography.Compact>
        ) : null}
      </View>
      {children}
    </Animated.View>
  );
}

function WorkingPickChips({
  picks,
  reducedMotion,
}: {
  picks: readonly string[];
  reducedMotion: boolean;
}) {
  if (picks.length === 0) return null;
  return (
    <View className="ml-7 flex-row flex-wrap gap-1.5">
      {picks.map((pick) => (
        <Animated.View
          key={pick}
          entering={reducedMotion ? undefined : fadeFastEnter}
          className="rounded-full border border-border-subtle bg-secondary/50 px-2.5 py-0.5"
        >
          <Typography.Compact tone="muted">{pick}</Typography.Compact>
        </Animated.View>
      ))}
    </View>
  );
}

export type AgentCreateWorkingProps = {
  name: string;
  promptAside?: string;
  promptDone: boolean;
  promptLabel: string;
  promptLines: readonly { id: string; text: string }[];
  purpose?: string;
  renderAvatar: (size: number) => ReactNode;
  savingDone: boolean;
  savingLabel: string;
  showSaving: boolean;
  showSkills: boolean;
  showTools: boolean;
  skillPicks: readonly string[];
  skillsDone: boolean;
  skillsLabel: string;
  subtitle: string;
  toolPicks: readonly string[];
  toolsDone: boolean;
  toolsLabel: string;
};

/**
 * Animated auto-configuration progress stage displaying Cherry IP motion
 * synchronized with streamed instructions, tool picks, skill matching, and persistence.
 */
export function AgentCreateWorking({
  name,
  promptAside,
  promptDone,
  promptLabel,
  promptLines,
  purpose,
  renderAvatar,
  savingDone,
  savingLabel,
  showSaving,
  showSkills,
  showTools,
  skillPicks,
  skillsDone,
  skillsLabel,
  subtitle,
  toolPicks,
  toolsDone,
  toolsLabel,
}: AgentCreateWorkingProps) {
  const reducedMotion = useLiveReducedMotion();

  return (
    <ScrollView
      alwaysBounceVertical={false}
      contentContainerClassName="px-4 py-8"
      showsVerticalScrollIndicator={false}
      testID="agent-create-working-view"
    >
      <View className={`mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-6`}>
        <View className="items-center gap-2">
          <AgentCreationHero haloActive renderAvatar={renderAvatar} variant="working" />
          <View className="mt-1">
            <Typography.SectionTitle align="center" numberOfLines={1}>
              {name.trim()}
            </Typography.SectionTitle>
          </View>
          {purpose?.trim() ? (
            <View className="px-4">
              <Typography.Compact align="center" numberOfLines={2} tone="muted">
                {purpose.trim()}
              </Typography.Compact>
            </View>
          ) : null}
          <Typography.Compact align="center" tone="muted">
            {subtitle}
          </Typography.Compact>
        </View>

        <Animated.View
          layout={reducedMotion ? undefined : rowLayoutTransition}
          className="gap-3.5 rounded-2xl border border-border-subtle bg-card p-4"
        >
          <WorkingStepRow
            aside={promptAside}
            done={promptDone}
            label={promptLabel}
            reducedMotion={reducedMotion}
          >
            {!promptDone && promptLines.length > 0 ? (
              <View className="ml-7 gap-1 overflow-hidden rounded-xl bg-secondary/60 px-3 py-2">
                {promptLines.map((entry) => (
                  <Typography.Compact key={entry.id} numberOfLines={1} tone="muted">
                    {entry.text}
                  </Typography.Compact>
                ))}
              </View>
            ) : null}
          </WorkingStepRow>

          {showTools ? (
            <WorkingStepRow done={toolsDone} label={toolsLabel} reducedMotion={reducedMotion}>
              <WorkingPickChips picks={toolPicks} reducedMotion={reducedMotion} />
            </WorkingStepRow>
          ) : null}

          {showSkills ? (
            <WorkingStepRow done={skillsDone} label={skillsLabel} reducedMotion={reducedMotion}>
              <WorkingPickChips picks={skillPicks} reducedMotion={reducedMotion} />
            </WorkingStepRow>
          ) : null}

          {showSaving ? (
            <WorkingStepRow done={savingDone} label={savingLabel} reducedMotion={reducedMotion} />
          ) : null}
        </Animated.View>
      </View>
    </ScrollView>
  );
}
