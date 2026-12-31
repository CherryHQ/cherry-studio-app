import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { Button } from '@ui/components/button';
import { Image, type ImageProps } from '@ui/components/image';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack } from '@ui/layout/content-stack';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { duration, easing, spring } from '@ui/motion/tokens';
import { useCommittedCallback } from '@ui/utils/use-committed-callback';
import {
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import type { GalleryOrigin } from '../strip';

export type GalleryStageHandle = { back(): void };
export type GalleryStageItem = {
  id: string;
  title: string;
  summary: string;
  category: string;
  preview: ImageProps['source'];
};

type StageProps<T extends GalleryStageItem> = {
  ref?: Ref<GalleryStageHandle>;
  items: readonly T[];
  categories: readonly { value: string; label: string; testID?: string }[];
  initialId?: string;
  origin?: GalleryOrigin & { id: string };
  actionLabel: string;
  backLabel: string;
  actionTestID?: string;
  backTestID?: string;
  onClose(): void;
  onExitPanel?(): void;
  renderPanel(item: T): ReactNode;
};

const cardAspect = 16 / 9;
const cardGap = 14;
const sideScale = 0.84;
const sideOpacity = 0.5;
const dismissDistance = 120;
const dismissVelocity = 900;
const enterDuration = 280;
const exitDuration = 220;
const modeDuration = 260;
const easeOut = easing.settle;

/**
 * The template stage. Motion contract: opening grows the tapped card out of
 * its place in the gallery and the backdrop fades in; pulling the card down
 * follows the finger and, past a threshold or with a flick, shrinks it back to
 * where it came from (any other template fades away instead); "Use template"
 * moves the same card up to make room for its fields rather than opening a
 * page. Every transition starts from the current frame, so a new gesture can
 * take over mid-flight. With Reduce Motion the stage appears, switches, and
 * closes without travel.
 */
export function GalleryStage<T extends GalleryStageItem>({
  ref,
  items,
  initialId,
  origin,
  categories,
  onClose,
  onExitPanel,
  actionLabel,
  backLabel,
  actionTestID,
  backTestID,
  renderPanel,
}: StageProps<T>) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const reducedMotion = useLiveReducedMotion();
  const [category, setCategory] = useState('all');
  const [listStart] = useState(() =>
    Math.max(
      0,
      items.findIndex((template) => template.id === initialId),
    ),
  );
  const [index, setIndex] = useState(listStart);
  const [listInitialIndex, setListInitialIndex] = useState(listStart);
  const [mode, setMode] = useState<'browse' | 'use'>('browse');
  const visibleItems = useMemo(
    () => (category === 'all' ? items : items.filter((template) => template.category === category)),
    [category, items],
  );
  const current = visibleItems[Math.min(index, visibleItems.length - 1)];

  const tabsTop = insets.top + 8;
  const cardTop = tabsTop + 56;
  // Title, summary, and the action sit right under the card; the card takes the rest.
  const footerHeight = 180 + Math.max(insets.bottom, 16);
  const isWideLandscape = screenWidth >= 800 && screenWidth > screenHeight;
  const maxStageCardHeight = isWideLandscape ? 460 : screenHeight;
  const cardHeight = Math.min(
    screenWidth * 0.7 * cardAspect,
    screenHeight - cardTop - footerHeight,
    maxStageCardHeight,
  );
  const cardWidth = cardHeight / cardAspect;
  const snap = cardWidth + cardGap;
  const useCardHeight = Math.min(cardHeight * 0.55, screenHeight * 0.3);
  const useCardTop = insets.top + 60;
  const panelTop = useCardTop + useCardHeight + 16;

  const scrollX = useSharedValue(listStart * snap);
  const presence = useSharedValue(reducedMotion ? 1 : 0);
  const backdropOpacity = useSharedValue(reducedMotion ? 1 : 0);
  const drag = useSharedValue(0);
  const useProgress = useSharedValue(0);
  const closing = useSharedValue(false);
  const hasEntered = useSharedValue(false);
  const hasOrigin = Boolean(origin && origin.id === current?.id);
  const hasOriginShared = useSharedValue(hasOrigin);
  const reducedMotionShared = useSharedValue(reducedMotion);
  const snapShared = useSharedValue(snap);
  const screenHeightShared = useSharedValue(screenHeight);

  useLayoutEffect(() => {
    hasOriginShared.set(hasOrigin);
    reducedMotionShared.set(reducedMotion);
    snapShared.set(snap);
    screenHeightShared.set(screenHeight);
  }, [
    hasOrigin,
    hasOriginShared,
    reducedMotion,
    reducedMotionShared,
    screenHeight,
    screenHeightShared,
    snap,
    snapShared,
  ]);

  const handleClose = useCommittedCallback(onClose);

  useAnimatedReaction(
    () => reducedMotionShared.get(),
    (reduced) => {
      if (!reduced && !hasEntered.get() && !closing.get()) {
        hasEntered.set(true);
        presence.set(withTiming(1, { duration: enterDuration, easing: easeOut }));
        backdropOpacity.set(withTiming(1, { duration: enterDuration, easing: easeOut }));
      }
    },
  );

  const updateIndex = useCallback(
    (next: number) => setIndex(Math.max(0, Math.min(next, visibleItems.length - 1))),
    [visibleItems.length],
  );
  useAnimatedReaction(
    () => Math.round(scrollX.get() / Math.max(1, snapShared.get())),
    (next, previous) => {
      if (previous !== null && next !== previous) scheduleOnRN(updateIndex, next);
    },
  );
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollX.set(event.contentOffset.x);
  });

  const startDismiss = useCallback(
    (releaseVelocity = 0) => {
      'worklet';
      if (closing.get()) return;
      closing.set(true);
      if (reducedMotionShared.get()) {
        scheduleOnRN(handleClose);
        return;
      }
      cancelAnimation(presence);
      cancelAnimation(backdropOpacity);
      cancelAnimation(drag);
      backdropOpacity.set(withTiming(0, { duration: exitDuration, easing: easeOut }));
      if (hasOriginShared.get()) {
        drag.set(withTiming(0, { duration: exitDuration, easing: easeOut }));
        presence.set(
          withTiming(0, { duration: exitDuration, easing: easeOut }, (finished) => {
            if (finished) scheduleOnRN(handleClose);
          }),
        );
        return;
      }
      const currentDrag = drag.get();
      if (currentDrag > 0 || releaseVelocity > 0) {
        const travel = Math.max(currentDrag + 80, screenHeightShared.get() * 0.25);
        drag.set(withTiming(travel, { duration: exitDuration, easing: easeOut }));
      }
      presence.set(
        withTiming(0, { duration: exitDuration, easing: easeOut }, (finished) => {
          if (finished) scheduleOnRN(handleClose);
        }),
      );
    },
    [
      backdropOpacity,
      closing,
      drag,
      handleClose,
      hasOriginShared,
      presence,
      reducedMotionShared,
      screenHeightShared,
    ],
  );

  const dismiss = useCallback(() => {
    scheduleOnUI(startDismiss);
  }, [startDismiss]);
  const enterUse = useCallback(() => {
    setMode('use');
    useProgress.set(reducedMotion ? 1 : withTiming(1, { duration: modeDuration, easing: easeOut }));
  }, [reducedMotion, useProgress]);
  const exitUse = useCallback(() => {
    onExitPanel?.();
    setMode('browse');
    useProgress.set(reducedMotion ? 0 : withTiming(0, { duration: modeDuration, easing: easeOut }));
  }, [onExitPanel, reducedMotion, useProgress]);
  const selectCategory = useCallback(
    (next: string) => {
      setCategory(next);
      setListInitialIndex(0);
      setIndex(0);
      scrollX.set(0);
    },
    [scrollX],
  );

  const back = mode === 'use' ? exitUse : dismiss;
  useImperativeHandle(ref, () => ({ back }), [back]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(mode === 'browse')
        .activeOffsetY(14)
        .failOffsetX([-14, 14])
        .onUpdate((event) => {
          if (closing.get()) return;
          const nextDrag = Math.max(0, event.translationY);
          drag.set(nextDrag);
          backdropOpacity.set(1 - Math.min(nextDrag / 400, 0.6));
        })
        .onEnd((event) => {
          if (closing.get()) return;
          if (event.translationY > dismissDistance || event.velocityY > dismissVelocity) {
            startDismiss(event.velocityY);
          } else {
            drag.set(
              withSpring(0, {
                ...spring.settle,
                reduceMotion: ReduceMotion.System,
                velocity: event.velocityY,
              }),
            );
            backdropOpacity.set(withTiming(1, { duration: duration.fast, easing: easeOut }));
          }
        }),
    [backdropOpacity, closing, drag, mode, startDismiss],
  );

  const fromOrigin =
    origin && origin.id === current?.id
      ? {
          scale: origin.width / cardWidth,
          x: origin.x + origin.width / 2 - screenWidth / 2,
          y: origin.y + origin.height / 2 - (cardTop + cardHeight / 2),
        }
      : undefined;
  const useScale = useCardHeight / cardHeight;
  const useOffset = useCardTop + useCardHeight / 2 - (cardTop + cardHeight / 2);
  const groupStyle = useAnimatedStyle(() => {
    const p = presence.get();
    const u = useProgress.get();
    const d = drag.get();
    const startScale = fromOrigin ? fromOrigin.scale : 0.9;
    const dragScale = 1 - Math.min(d / screenHeight, 0.5) * 0.5;
    return {
      opacity: fromOrigin ? 1 : p,
      transform: [
        { translateX: (fromOrigin?.x ?? 0) * (1 - p) },
        { translateY: (fromOrigin?.y ?? 0) * (1 - p) + useOffset * u + d },
        { scale: (startScale + (1 - startScale) * p) * (1 + (useScale - 1) * u) * dragScale },
      ],
    };
  });
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.get(),
  }));
  const browseChromeStyle = useAnimatedStyle(() => {
    const p = presence.get();
    return { opacity: p * p * (1 - useProgress.get()) * (1 - Math.min(drag.get() / 200, 1)) };
  });
  const infoStyle = useAnimatedStyle(() => {
    const position = scrollX.get() / snap;
    const settle = 1 - Math.min(1, Math.abs(position - Math.round(position)) * 2.2);
    const p = presence.get();
    return {
      opacity: p * p * settle * (1 - useProgress.get()) * (1 - Math.min(drag.get() / 200, 1)),
    };
  });
  const useChromeStyle = useAnimatedStyle(() => ({
    opacity: useProgress.get(),
    transform: [{ translateY: (1 - useProgress.get()) * 24 }],
  }));

  if (!current) return null;

  return (
    <GestureDetector gesture={pan}>
      <ContentStack accessibilityViewIsModal size="fill" onAccessibilityEscape={back}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdropStyle]}>
          <View className="absolute inset-0 bg-background" />
          <Image
            blurRadius={40}
            contentFit="cover"
            source={current.preview}
            style={styles.ambient}
            transition={reducedMotion ? 0 : 180}
          />
          <View className="absolute inset-0 bg-background/55" />
        </Animated.View>

        <Animated.View
          pointerEvents={mode === 'browse' ? 'auto' : 'none'}
          className="absolute inset-x-0 gap-2.5"
          style={[{ top: tabsTop }, browseChromeStyle]}
        >
          <View className="mx-auto h-1.5 w-9 rounded-full bg-border-strong" />
          <ScrollView
            contentContainerClassName="grow justify-center gap-5 px-6"
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {categories.map(({ value, label, testID }) => (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: value === category }}
                hitSlop={8}
                key={value}
                onPress={() => selectCategory(value)}
                testID={testID}
              >
                <Text
                  className={
                    value === category
                      ? 'font-semibold text-foreground text-sm'
                      : 'text-muted-foreground text-sm'
                  }
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>

        <Animated.View style={[styles.group, { height: cardHeight, top: cardTop }, groupStyle]}>
          <Animated.FlatList
            contentContainerStyle={{ paddingHorizontal: (screenWidth - snap) / 2 }}
            data={visibleItems}
            decelerationRate="fast"
            disableIntervalMomentum
            getItemLayout={(_data, itemIndex) => ({
              index: itemIndex,
              length: snap,
              offset: snap * itemIndex,
            })}
            horizontal
            initialScrollIndex={listInitialIndex}
            key={category}
            keyExtractor={(template) => template.id}
            onScroll={onScroll}
            renderItem={({ index: itemIndex, item }) => (
              <StageCard
                cardHeight={cardHeight}
                cardWidth={cardWidth}
                drag={drag}
                index={itemIndex}
                presence={presence}
                scrollX={scrollX}
                snap={snap}
                template={item}
                useProgress={useProgress}
              />
            )}
            scrollEnabled={mode === 'browse'}
            scrollEventThrottle={16}
            showsHorizontalScrollIndicator={false}
            snapToInterval={snap}
          />
        </Animated.View>

        <Animated.View
          pointerEvents={mode === 'browse' ? 'box-none' : 'none'}
          className="absolute inset-x-0 gap-6"
          style={{ top: cardTop + cardHeight + 28 }}
        >
          <Animated.View className="items-center gap-1 px-8" style={infoStyle}>
            <Typography.SectionTitle align="center" numberOfLines={1}>
              {current.title}
            </Typography.SectionTitle>
            <Typography.Description align="center" numberOfLines={2}>
              {current.summary}
            </Typography.Description>
          </Animated.View>
          <Animated.View className="px-6" style={browseChromeStyle}>
            <Button onPress={enterUse} shape="pill" size="lg" testID={actionTestID}>
              <Button.Label>{actionLabel}</Button.Label>
            </Button>
          </Animated.View>
        </Animated.View>

        {mode === 'use' ? (
          <>
            <Animated.View
              className="flex-row items-center px-4"
              style={[styles.actionHeader, { top: insets.top + 8 }, useChromeStyle]}
            >
              <Pressable
                accessibilityLabel={backLabel}
                accessibilityRole="button"
                className="size-11 items-center justify-center rounded-full border border-border-subtle bg-card active:opacity-70"
                hitSlop={4}
                onPress={exitUse}
                testID={backTestID}
              >
                <Glyph icon={ArrowLeftIcon} size="control" />
              </Pressable>
              <Text
                className="mx-3 flex-1 text-center font-semibold text-foreground text-lg"
                numberOfLines={1}
              >
                {current.title}
              </Text>
              <View className="size-11" />
            </Animated.View>
            <Animated.View style={[styles.panel, { top: panelTop }, useChromeStyle]}>
              {renderPanel(current)}
            </Animated.View>
          </>
        ) : null}
      </ContentStack>
    </GestureDetector>
  );
}

function StageCard({
  cardHeight,
  cardWidth,
  drag,
  index,
  presence,
  scrollX,
  snap,
  template,
  useProgress,
}: {
  cardHeight: number;
  cardWidth: number;
  drag: SharedValue<number>;
  index: number;
  presence: SharedValue<number>;
  scrollX: SharedValue<number>;
  snap: number;
  template: GalleryStageItem;
  useProgress: SharedValue<number>;
}) {
  const slotStyle = useAnimatedStyle(() => {
    const distance = Math.abs(scrollX.get() / snap - index);
    const p = presence.get();
    const neighbours = p * p * (1 - useProgress.get()) * (1 - Math.min(drag.get() / 200, 1));
    return {
      opacity:
        interpolate(distance, [0, 1], [1, sideOpacity], Extrapolation.CLAMP) *
        (distance < 0.5 ? 1 : neighbours),
      transform: [{ scale: interpolate(distance, [0, 1], [1, sideScale], Extrapolation.CLAMP) }],
    };
  });

  return (
    <Animated.View
      className="items-center justify-center"
      style={[{ height: cardHeight, width: snap }, slotStyle]}
    >
      <View
        accessibilityLabel={template.title}
        accessibilityRole="image"
        className="overflow-hidden rounded-4xl border border-border-subtle bg-secondary"
        style={{ height: cardHeight, width: cardWidth }}
      >
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          source={template.preview}
          className="size-full"
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ambient: { ...StyleSheet.absoluteFill, transform: [{ scale: 1.2 }] },
  group: { left: 0, position: 'absolute', right: 0 },
  panel: { bottom: 0, left: 0, position: 'absolute', right: 0 },
  actionHeader: { left: 0, position: 'absolute', right: 0 },
});
