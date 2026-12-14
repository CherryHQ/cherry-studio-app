import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ScrollView, Text, View, type ViewInstance } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, {
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { G, Path } from 'react-native-svg';

import { ContentStack, Inline } from '../../layout/content-stack';
import { PageContainer } from '../../layout/page-container';
import { useLiveReducedMotion } from '../../motion-preferences';
import { fadeFastEnter } from '../../motion/presets';
import { duration, easing } from '../../motion/tokens';
import { cn } from '../../utils/cn';
import { Button } from '../button';
import { Typography } from '../typography';
import {
  OnboardingButton,
  OnboardingChoice,
  OnboardingConsent,
  OnboardingField,
  OnboardingLink,
  OnboardingMessage,
  OnboardingOption,
  OnboardingQuietAction,
} from './controls';
import {
  LOGO_ASPECT_RATIO,
  LOGO_VIEWBOX_HEIGHT,
  LOGO_VIEWBOX_INSET,
  LOGO_VIEWBOX_WIDTH,
} from './mark/constants';
import { LogoDrawAnimation, type LogoDrawAnimationRef } from './mark/logo-draw-animation';
import { logoBrandColors } from './mark/logo-palette';
import { CHECK_FILL, SWIRL_LEFT_FILL, SWIRL_RIGHT_FILL } from './mark/logo-paths';

const HERO_SIZE = 104;
const DOCK_SIZE = 28;

/** Artwork from the supplied welcome screen; no shared settings or sign-in chrome. */
function OnboardingMark({ size = HERO_SIZE }: { size?: number }) {
  return (
    <Svg
      height={size}
      viewBox={`0 0 ${LOGO_VIEWBOX_WIDTH} ${LOGO_VIEWBOX_HEIGHT}`}
      width={size * LOGO_ASPECT_RATIO}
    >
      <G transform={`translate(${LOGO_VIEWBOX_INSET} ${LOGO_VIEWBOX_INSET})`}>
        <Path d={SWIRL_LEFT_FILL} fill={logoBrandColors.swirl} />
        <Path d={SWIRL_RIGHT_FILL} fill={logoBrandColors.swirl} />
        <Path d={CHECK_FILL} fill={logoBrandColors.check} />
      </G>
    </Svg>
  );
}

export type FirstUseProps = {
  children?: ReactNode;
  description?: string;
  footer?: ReactNode;
  headerAction?: ReactNode;
  back?: { onPress: () => void; label: string; testID?: string };
  brandName: string;
  startupCoverVisible: boolean;
  step?: { current: number; total: number; label: string };
  testID?: string;
  title: string;
  variant?: 'welcome' | 'step' | 'list' | 'content';
};

/**
 * First-use continuity: Start docks the same mark into its measured header slot. Only transforms
 * run on the UI thread; interruptions retarget the current value. Reduce Motion docks immediately.
 * The measured slots follow window size and text reflow rather than assuming a phone geometry.
 */
function Page({
  children,
  description,
  footer,
  headerAction,
  back,
  brandName,
  startupCoverVisible,
  step,
  testID,
  title,
  variant = 'step',
}: FirstUseProps) {
  const insets = useSafeAreaInsets();

  const welcome = variant === 'welcome';
  const reducedMotion = useLiveReducedMotion();
  const autoPlay = welcome && !reducedMotion && !startupCoverVisible;
  // Only an entry from the welcome screen needs a measured, moving mark.
  const [hasHeroMotion, setHasHeroMotion] = useState(welcome);
  if (welcome && !hasHeroMotion) setHasHeroMotion(true);
  const root = useRef<ViewInstance>(null);
  const hero = useRef<ViewInstance>(null);
  const dock = useRef<ViewInstance>(null);
  const [measured, setMeasured] = useState(false);
  const origin = useSharedValue({ x: 0, y: 0 });
  const destination = useSharedValue({ x: 0, y: 0 });
  const progress = useSharedValue(welcome ? 0 : 1);

  // Starting setup settles the drawing before the spatial transition.
  const attachLogo = useCallback(
    (logo: LogoDrawAnimationRef | null) => {
      if (!welcome) logo?.finish();
    },
    [welcome],
  );

  useAnimatedReaction(
    () => (hasHeroMotion ? (welcome ? 0 : 1) : undefined),
    (target) => {
      if (target === undefined) return;
      progress.set(
        reducedMotion
          ? target
          : withTiming(target, {
              duration: duration.base,
              easing: easing.settle,
              reduceMotion: ReduceMotion.Never,
            }),
      );
    },
  );

  const measure = () => {
    if (!hasHeroMotion) return;
    root.current?.measureInWindow((rootX, rootY) => {
      dock.current?.measureInWindow((x, y) => {
        destination.set({ x: x - rootX, y: y - rootY });
        if (!welcome) setMeasured(true);
      });
      hero.current?.measureInWindow((x, y) => {
        origin.set({ x: x - rootX, y: y - rootY });
        setMeasured(true);
      });
    });
  };
  const markStyle = useAnimatedStyle(() => {
    const p = progress.get();
    const start = origin.get();
    const end = destination.get();
    return {
      transform: [
        { translateX: start.x + (end.x - start.x) * p },
        { translateY: start.y + (end.y - start.y) * p },
        { scale: 1 + (DOCK_SIZE / HERO_SIZE - 1) * p },
      ],
    };
  });
  const heading = (
    <Animated.View
      className="gap-3"
      entering={reducedMotion ? undefined : fadeFastEnter}
      key={title}
    >
      <Text
        accessibilityRole="header"
        className={cn(
          'font-semibold text-foreground',
          welcome ? 'text-center text-3xl' : 'text-2xl',
        )}
      >
        {title}
      </Text>
      {description ? (
        <Text className={`text-base text-muted-foreground${welcome ? ' text-center' : ''}`}>
          {description}
        </Text>
      ) : null}
    </Animated.View>
  );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      enabled={variant !== 'content' && variant !== 'list'}
      style={{ flex: 1 }}
    >
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top }} testID={testID}>
        <ContentStack ref={root} size="fill" onLayout={measure}>
          <View
            className={cn(
              'flex-row items-center justify-between px-6 py-3',
              welcome ? 'min-h-20' : 'min-h-16',
            )}
          >
            <Inline gap="item">
              <View
                ref={dock}
                onLayout={measure}
                style={{ height: DOCK_SIZE, width: DOCK_SIZE * LOGO_ASPECT_RATIO }}
              >
                {!hasHeroMotion ? <OnboardingMark size={DOCK_SIZE} /> : null}
              </View>
              {!welcome ? <Typography.Heading>{brandName}</Typography.Heading> : null}
            </Inline>
            {!welcome ? (
              <ContentStack size="compress">
                {headerAction ??
                  (back ? (
                    <Button onPress={back.onPress} size="sm" variant="ghost" testID={back.testID}>
                      {back.label}
                    </Button>
                  ) : null)}
              </ContentStack>
            ) : null}
          </View>
          {!welcome && step ? (
            <View
              accessible
              accessibilityLabel={step.label}
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: step.total, now: step.current }}
              className="flex-row gap-1.5 px-6 pt-2 pb-3"
            >
              {Array.from({ length: step.total }, (_, index) => (
                <View
                  className={cn(
                    'h-0.5 flex-1 rounded-full',
                    index < step.current ? 'bg-foreground' : 'bg-border',
                  )}
                  key={index}
                />
              ))}
            </View>
          ) : null}
          {variant === 'content' ? (
            <>
              <View className={cn('px-6', description ? 'py-6' : 'pt-2 pb-4')}>{heading}</View>
              <ContentStack size="viewport">{children}</ContentStack>
            </>
          ) : variant === 'list' ? (
            // Keep list actions at the page bottom while the keyboard resizes only the content.
            <KeyboardAvoidingView
              automaticOffset
              behavior="padding"
              style={{ flex: 1, minHeight: 0 }}
            >
              <View className="min-h-0 flex-1 gap-6 pt-6">
                <PageContainer gutter="wide">{heading}</PageContainer>
                {children}
              </View>
            </KeyboardAvoidingView>
          ) : (
            <ScrollView
              automaticallyAdjustKeyboardInsets={false}
              contentContainerClassName={
                welcome
                  ? 'flex-grow justify-center gap-8 px-6 pt-12 pb-52'
                  : 'flex-grow gap-6 px-6 pt-6 pb-6'
              }
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {welcome ? (
                <ContentStack align="center">
                  <View
                    ref={hero}
                    onLayout={measure}
                    style={{ height: HERO_SIZE, width: HERO_SIZE * LOGO_ASPECT_RATIO }}
                  />
                </ContentStack>
              ) : null}
              {heading}
              {children}
            </ScrollView>
          )}
          {footer ? (
            <View
              className="gap-3 px-6 pt-3"
              style={{ paddingBottom: Math.max(insets.bottom, 24) }}
            >
              {footer}
            </View>
          ) : null}
          {/* Mount the drawing at its first frame as the cover leaves. */}
          {hasHeroMotion && measured && (!welcome || reducedMotion || autoPlay) ? (
            <Animated.View
              className="absolute top-0 left-0"
              pointerEvents="none"
              style={[{ transformOrigin: 'top left' }, markStyle]}
            >
              {reducedMotion ? (
                <OnboardingMark />
              ) : (
                <LogoDrawAnimation ref={attachLogo} autoPlay={autoPlay} size={HERO_SIZE} />
              )}
            </Animated.View>
          ) : null}
        </ContentStack>
      </View>
    </KeyboardAvoidingView>
  );
}

function Group({ children, compact }: { children: ReactNode; compact?: boolean }) {
  return <View className={compact ? 'gap-3 px-6' : 'gap-4 px-6'}>{children}</View>;
}

export const FirstUse = Object.assign(Page, {
  Group,
  Button: OnboardingButton,
  Choice: OnboardingChoice,
  Consent: OnboardingConsent,
  Field: OnboardingField,
  Link: OnboardingLink,
  Message: OnboardingMessage,
  Option: OnboardingOption,
  QuietAction: OnboardingQuietAction,
});
