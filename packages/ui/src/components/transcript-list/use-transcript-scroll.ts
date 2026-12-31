import type { LegendListRef } from '@legendapp/list/react-native';
import type { RefObject } from 'react';
import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  type ScrollView,
} from 'react-native';
import { useGenericKeyboardHandler } from 'react-native-keyboard-controller';
import {
  scrollTo,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { createSynchronizable, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { ConversationReadingContext } from '../../layout/reading-dock';
import { spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { isMessageListAtBottom, type ReadingDockDrag, trackReadingDockDrag } from './list-metrics';
import type { TranscriptAnchor } from './scroll-anchor';
import { computeScrollAnchor, getSearchViewOffset, resolveRestoreTarget } from './scroll-anchor';
import type { SearchTargetHandle } from './search-target';
import type { TranscriptItem, TranscriptListOptions, TranscriptMemory } from './types';
import {
  type FollowingReason,
  type ReadingReason,
  useViewportFollowState,
} from './use-viewport-follow-state';

// A negative value cancels the spring and releases the scroll view to the next owner.
const IDLE_FOLLOW_OFFSET = -1;
const FOLLOW_OFFSET_TOLERANCE = 0.5;
const SAVE_THROTTLE_MS = 200;
const ANCHOR_SAMPLE_INTERVAL_MS = 40;
const KEYBOARD_DISMISS_WAIT_FALLBACK_MS = 180;
// A failed blur can leave the pending signal set. After one late keyboard
// transition window, follow the still-visible keyboard even without new rows.
const KEYBOARD_DISMISS_RECOVERY_MS = 500;

type MessageListScrollControllerInputs = {
  memory?: TranscriptMemory;
  bottomAccessoryHeight?: SharedValue<number>;
  contentHeight?: SharedValue<{ dataKey: string | undefined; height: number }>;
  contentTopInset: number;
  dataKey: string | undefined;
  enteringMessageId: string | undefined;
  initialLayoutReady: boolean;
  initialScrollTarget?: TranscriptListOptions['initialScrollTarget'];
  hasNewerMessages: boolean;
  isKeyboardDismissPending?: SharedValue<boolean>;
  keyboardLift?: SharedValue<number>;
  listRef: RefObject<LegendListRef | null>;
  messages: readonly TranscriptItem[];
  onReady: (() => void) | undefined;
  onTargetRestored?: TranscriptListOptions['onTargetRestored'];
  onReturnToLatest?: () => void;
  viewportHeight?: SharedValue<number>;
  visualBottomInset: SharedValue<number>;
};

function getDismissingLift(inputs: MessageListScrollControllerInputs) {
  return inputs.isKeyboardDismissPending?.get() ? (inputs.keyboardLift?.get() ?? 0) : 0;
}

// LegendList retries end-relative requests against the changing range. Use a
// fixed offset so it cannot subtract the same lift again as the keyboard closes.
function scrollToDismissedEdge(
  list: LegendListRef,
  lift: number,
  bottomAccessoryHeight?: SharedValue<number>,
) {
  const { contentLength, scroll, scrollLength } = list.getState();
  if (scrollLength <= 0) return;
  // A capped inset leaves no visible rows. The accessory may also shrink
  // on blur, so wait for the measured end or the bounded recovery.
  if (lift + Math.max(0, bottomAccessoryHeight?.get() ?? 0) >= scrollLength) return;
  const height = contentLength - lift;
  if (isMessageListAtBottom(scroll, height, scrollLength)) return;
  return list.scrollToOffset({ animated: false, offset: Math.max(0, height - scrollLength) });
}

type ObservedScrollAnchor = Readonly<{
  anchor: TranscriptAnchor;
  dataKey: string;
}>;

function areScrollAnchorsEqual(a: TranscriptAnchor, b: TranscriptAnchor): boolean {
  return a === b || (a !== null && b !== null && a.key === b.key && a.offset === b.offset);
}

export function useTranscriptScroll(inputs: MessageListScrollControllerInputs) {
  const inputsRef = useRef(inputs);
  const searchTargetRef = useRef<SearchTargetHandle>(null);
  const { controller: follow, isFollowingForRender } = useViewportFollowState();
  const readingActions = use(ConversationReadingContext)?.actions;
  const dockDrag = useRef<ReadingDockDrag | null>(null);
  useLayoutEffect(() => {
    if (isFollowingForRender) readingActions?.expand();
  }, [isFollowingForRender, readingActions]);
  useLayoutEffect(
    () => () => {
      dockDrag.current = null;
      readingActions?.expand();
    },
    [inputs.dataKey, readingActions],
  );
  const isKeyboardTransitioning = useSharedValue(false);
  const reducedMotion = useLiveReducedMotion();
  const scrollView = useAnimatedRef<ScrollView>();
  const scrollOffset = useSharedValue(0);
  const followOffset = useSharedValue(IDLE_FOLLOW_OFFSET);
  // Shared-value writes from JS queue behind work already posted to the native UI
  // thread. A drag must invalidate that work before it can start a new spring.
  const [followGeneration] = useState(() =>
    Platform.OS === 'web' ? undefined : createSynchronizable(0, { fixedType: true }),
  );
  const lastAppliedFollowOffset = useSharedValue(IDLE_FOLLOW_OFFSET);
  const applyFollowScroll = useCallback(
    (offset: number, shrinking = false) => {
      'worklet';
      if (isKeyboardTransitioning.get()) return;
      // The keyboard may have moved ahead since the spring was seeded.
      if (!shrinking && offset <= scrollOffset.get()) return;
      const last = lastAppliedFollowOffset.get();
      if (last >= 0 && Math.abs(offset - last) < FOLLOW_OFFSET_TOLERANCE) return;
      lastAppliedFollowOffset.set(offset);
      scrollTo(scrollView, 0, offset, false);
    },
    [isKeyboardTransitioning, lastAppliedFollowOffset, scrollOffset, scrollView],
  );
  useAnimatedReaction(
    () => followOffset.get(),
    (offset) => {
      if (offset >= 0) applyFollowScroll(offset);
    },
  );
  const listInstance = useMemo(() => ({ dataKey: inputs.dataKey }), [inputs.dataKey]);
  const activeListInstanceRef = useRef(listInstance);
  const loadedListInstanceRef = useRef<typeof listInstance | null>(null);
  const didRestoreRef = useRef(false);
  const suppressSaveRef = useRef(true);
  const restoreGenerationRef = useRef(0);
  const lastSaveAtRef = useRef(0);
  const lastAnchorSampleAtRef = useRef(-Infinity);
  const readyFrameRef = useRef<number | null>(null);
  const sendFrameRef = useRef<number | null>(null);
  const pendingStickRef = useRef<{
    frame?: number;
    offsetWithoutAccessory?: number;
  } | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const dragSettleFrameRef = useRef<number | null>(null);
  const keyboardDismissFallbackRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    waitingMessageId?: string;
  } | null>(null);
  const scheduleLocalSendScrollRef = useRef<
    (messageId: string, options?: { ignorePendingDismiss?: boolean }) => void
  >(() => {});
  const viewportRef = useRef({ width: 0, collapsed: false });
  const liveEdgeScrollCountRef = useRef(0);
  const isMomentumScrollingRef = useRef(false);
  const userInteractionGenerationRef = useRef<number | null>(null);
  const observedScrollAnchorRef = useRef<ObservedScrollAnchor | null>(null);
  const lastPersistedAnchorRef = useRef<ObservedScrollAnchor | null>(null);
  const lastScrollOffsetYRef = useRef<number | null>(null);
  const processedEnteringMessageIdRef = useRef(inputs.enteringMessageId);
  const pendingEnteringMessageIdRef = useRef<string | undefined>(undefined);

  const isPersisted = useCallback(({ anchor, dataKey }: ObservedScrollAnchor) => {
    const persisted = lastPersistedAnchorRef.current;
    return persisted?.dataKey === dataKey && areScrollAnchorsEqual(persisted.anchor, anchor);
  }, []);

  const persistAnchor = useCallback(
    (next: ObservedScrollAnchor) => {
      if (isPersisted(next)) return;
      inputsRef.current.memory?.write(next.dataKey, next.anchor);
      lastPersistedAnchorRef.current = next;
    },
    [isPersisted],
  );

  const clearStoredAnchor = useCallback(() => {
    const dataKey = inputsRef.current.dataKey;
    if (dataKey) {
      const observed = { anchor: null, dataKey };
      observedScrollAnchorRef.current = observed;
      persistAnchor(observed);
    }
  }, [persistAnchor]);

  const flushObservedScrollAnchor = useCallback(
    (dataKey: string | undefined) => {
      const observed = observedScrollAnchorRef.current;
      if (dataKey && observed?.dataKey === dataKey) {
        persistAnchor(observed);
      }
    },
    [persistAnchor],
  );

  const deferScheduledStick = useCallback(() => {
    const pending = pendingStickRef.current;
    if (pending?.frame !== undefined) {
      cancelAnimationFrame(pending.frame);
      pending.frame = undefined;
    }
  }, []);

  const cancelScheduledStick = useCallback(
    (preservePending = false) => {
      if (followGeneration) followGeneration.setDirty(followGeneration.getDirty() + 1);
      followOffset.set(IDLE_FOLLOW_OFFSET);
      lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
      deferScheduledStick();
      if (!preservePending) pendingStickRef.current = null;
    },
    [deferScheduledStick, followGeneration, followOffset, lastAppliedFollowOffset],
  );

  const cancelDragSettle = useCallback(() => {
    if (dragSettleFrameRef.current !== null) {
      cancelAnimationFrame(dragSettleFrameRef.current);
      dragSettleFrameRef.current = null;
    }
  }, []);

  const cancelKeyboardDismissFallback = useCallback(() => {
    if (keyboardDismissFallbackRef.current !== null) {
      clearTimeout(keyboardDismissFallbackRef.current.timer);
      keyboardDismissFallbackRef.current = null;
    }
  }, []);

  // The native offset can already be ahead of the JS snapshot when the UI
  // thread starts or retargets a scroll.
  const {
    bottomAccessoryHeight: nativeBottomAccessoryHeight,
    contentHeight: nativeContentHeight,
    dataKey: activeDataKey,
    keyboardLift: nativeKeyboardLift,
    viewportHeight: nativeViewportHeight,
  } = inputs;
  const measureLiveEdge = useCallback(
    (accessoryHeight: number) => {
      'worklet';
      const content = nativeContentHeight?.get();
      const viewport = nativeViewportHeight?.get() ?? 0;
      if (!content || content.dataKey !== activeDataKey || content.height <= 0 || viewport <= 0) {
        return undefined;
      }
      const inset = Math.min(viewport, accessoryHeight + (nativeKeyboardLift?.get() ?? 0));
      return content.height + inset - viewport;
    },
    [activeDataKey, nativeContentHeight, nativeKeyboardLift, nativeViewportHeight],
  );

  const followMeasuredEdge = useCallback(
    (
      rawTarget: number,
      offsetWithoutAccessory: number | undefined,
      generation: number | undefined,
      recheck?: (request: { recheckGeneration: number }) => void,
    ) => {
      'worklet';
      if (generation !== followGeneration?.getDirty() || isKeyboardTransitioning.get()) return;
      let target = rawTarget;
      const accessoryHeight = nativeBottomAccessoryHeight?.get() ?? 0;
      const measuredEdge = measureLiveEdge(accessoryHeight);
      if (measuredEdge !== undefined) {
        // An older list snapshot can arrive after the native keyboard adapter
        // has already advanced. Only the measured range can require a retreat.
        target = Math.min(Math.max(0, measuredEdge), Math.max(target, scrollOffset.get()));
        // The iOS inset can precede its list update. The same gap can also mean
        // the body shrank. Re-read the list once before choosing a spring target.
        if (
          recheck &&
          generation !== undefined &&
          accessoryHeight > 0 &&
          measuredEdge - target >= FOLLOW_OFFSET_TOLERANCE
        ) {
          scheduleOnRN(recheck, { recheckGeneration: generation });
          return;
        }
      }
      const current = followOffset.get();
      const start = current >= 0 ? current : Math.max(0, scrollOffset.get());
      // Reapply the latest height to the offset before the first resize.
      // Any native progress already made counts towards this same limit.
      if (
        current < 0 &&
        offsetWithoutAccessory !== undefined &&
        target >= start &&
        target <= offsetWithoutAccessory + accessoryHeight + FOLLOW_OFFSET_TOLERANCE
      ) {
        if (target - start >= FOLLOW_OFFSET_TOLERANCE) applyFollowScroll(target);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
        return;
      }
      if (target - start < FOLLOW_OFFSET_TOLERANCE) {
        if (current >= 0) followOffset.set(IDLE_FOLLOW_OFFSET);
        if (start - target >= FOLLOW_OFFSET_TOLERANCE) applyFollowScroll(target, true);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
        return;
      }
      if (current < 0) {
        // Seed the applied marker at `start` so initializing the spring from the
        // current scroll offset does not emit a redundant same-frame scroll command.
        lastAppliedFollowOffset.set(start);
        followOffset.set(start);
      }
      followOffset.set(
        withSpring(target, { ...spring.settle, overshootClamping: true }, (finished) => {
          if (finished) {
            applyFollowScroll(target);
            followOffset.set(IDLE_FOLLOW_OFFSET);
            lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
          }
        }),
      );
    },
    [
      applyFollowScroll,
      followGeneration,
      followOffset,
      isKeyboardTransitioning,
      lastAppliedFollowOffset,
      measureLiveEdge,
      nativeBottomAccessoryHeight,
      scrollOffset,
    ],
  );

  const scheduleStickToBottom = useCallback(
    function schedule({
      offsetWithoutAccessory,
      reason,
      recheckGeneration,
    }: {
      offsetWithoutAccessory?: number;
      reason?: FollowingReason;
      recheckGeneration?: number;
    } = {}) {
      if (recheckGeneration !== undefined && recheckGeneration !== followGeneration?.getDirty()) {
        return;
      }
      // Keep the first resize even when a content notification queued the
      // frame or a send must finish before we can follow.
      const pending = (pendingStickRef.current ??= {});
      pending.offsetWithoutAccessory ??= offsetWithoutAccessory;
      if (
        liveEdgeScrollCountRef.current > 0 ||
        sendFrameRef.current !== null ||
        keyboardDismissFallbackRef.current?.waitingMessageId ||
        pending.frame !== undefined
      ) {
        return;
      }

      const generation = restoreGenerationRef.current;
      pending.frame = requestAnimationFrame(() => {
        pendingStickRef.current = null;
        if (
          generation !== restoreGenerationRef.current ||
          !follow.isFollowing() ||
          viewportRef.current.collapsed ||
          isKeyboardTransitioning.get()
        ) {
          return;
        }

        const current = inputsRef.current;
        const list = current.listRef.current;
        if (!list) return;
        if (keyboardDismissFallbackRef.current !== null) {
          // Follow the dismissed edge until native scrolling takes over.
          const lift = getDismissingLift(current);
          if (lift > 0) {
            void scrollToDismissedEdge(list, lift, current.bottomAccessoryHeight);
            return;
          }
          cancelKeyboardDismissFallback();
        }
        // An empty window can start following before the first measurement.
        // A positive layout will retry against the actual scroll range.
        const { contentLength, scroll, scrollLength } = list.getState();
        if (scrollLength <= 0) return;
        const target = Math.max(0, contentLength - scrollLength);
        if (!reducedMotion && current.messages.at(-1)?.role === 'assistant') {
          // The measured length already includes the composer inset. Retarget a
          // single spring even when the final height arrives after settlement.
          const native = list.getNativeScrollRef();
          if (native) {
            if (scrollView.current !== native) scrollView(native);
            scheduleOnUI(
              followMeasuredEdge,
              target,
              pending.offsetWithoutAccessory,
              followGeneration?.getDirty(),
              Platform.OS === 'ios' && recheckGeneration === undefined ? schedule : undefined,
            );
            return;
          }
        }
        followOffset.set(IDLE_FOLLOW_OFFSET);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
        // A send may have already applied the pending layout.
        if (reason !== 'local-send' || Math.abs(scroll - target) >= FOLLOW_OFFSET_TOLERANCE) {
          void list.scrollToEnd({ animated: false });
        }
      });
    },
    [
      cancelKeyboardDismissFallback,
      follow,
      followGeneration,
      followMeasuredEdge,
      followOffset,
      isKeyboardTransitioning,
      lastAppliedFollowOffset,
      reducedMotion,
      scrollView,
    ],
  );

  const scheduleKeyboardDismissRecovery = useCallback(() => {
    const timer = setTimeout(() => {
      keyboardDismissFallbackRef.current = null;
      if (follow.isFollowing()) scheduleStickToBottom();
    }, KEYBOARD_DISMISS_RECOVERY_MS);
    keyboardDismissFallbackRef.current = { timer };
  }, [follow, scheduleStickToBottom]);

  const scrollToLiveEdge = useCallback(
    async (reason: FollowingReason, options: { animated: boolean }) => {
      searchTargetRef.current?.clear();
      follow.enterFollowing(reason);
      cancelKeyboardDismissFallback();
      cancelScheduledStick(reason === 'local-send');
      // Native momentum events from this programmatic scroll must not complete
      // an earlier drag and accidentally opt the reader back into following.
      cancelDragSettle();
      isMomentumScrollingRef.current = false;
      userInteractionGenerationRef.current = null;
      clearStoredAnchor();
      const owner = activeListInstanceRef.current;
      liveEdgeScrollCountRef.current += 1;

      try {
        const current = inputsRef.current;
        if (current.onReturnToLatest) {
          current.onReturnToLatest();
        } else {
          const list = current.listRef.current;
          if (!list) return;
          const lift = reason === 'local-send' ? getDismissingLift(current) : 0;
          if (lift > 0) scheduleKeyboardDismissRecovery();
          if (reason === 'local-send' && viewportRef.current.collapsed) return;
          if (lift > 0) {
            await scrollToDismissedEdge(list, lift, current.bottomAccessoryHeight);
            return;
          }
          const { contentLength, scroll, scrollLength } = list.getState();
          if (reason === 'local-send' && scrollLength <= 0) return;
          // A no-op native animation may never report completion, which would
          // leave later content growth waiting on liveEdgeScrollCountRef forever.
          const isAtBottom = isMessageListAtBottom(scroll, contentLength, scrollLength);
          await list.scrollToEnd({
            animated: options.animated && !isAtBottom,
          });
        }
      } catch (error) {
        inputsRef.current.memory?.onScrollError?.(error, reason);
      } finally {
        if (owner === activeListInstanceRef.current) {
          liveEdgeScrollCountRef.current -= 1;
          if (liveEdgeScrollCountRef.current === 0 && pendingStickRef.current) {
            if (follow.isFollowing()) scheduleStickToBottom({ reason });
            else pendingStickRef.current = null;
          }
        }
      }
    },
    [
      cancelDragSettle,
      cancelKeyboardDismissFallback,
      cancelScheduledStick,
      clearStoredAnchor,
      follow,
      scheduleKeyboardDismissRecovery,
      scheduleStickToBottom,
    ],
  );

  /** Keeps the live edge exact whenever the viewport is in following mode. */
  const stickToBottomIfFollowing = useCallback(
    (offsetWithoutAccessory?: number) => {
      if (follow.isFollowing()) {
        scheduleStickToBottom({ offsetWithoutAccessory });
      }
    },
    [follow, scheduleStickToBottom],
  );

  // Android may clamp the keyboard controller's deferred scroll to the old range
  // before the larger inset commits. Recheck the live edge even without a spring.
  const isAndroid = Platform.OS === 'android';
  useAnimatedReaction(
    () => nativeBottomAccessoryHeight?.get() ?? 0,
    (current, previous) => {
      if (previous === null || current === previous || isKeyboardTransitioning.get()) return;
      const hadActiveSpring = followOffset.get() >= 0;
      if (hadActiveSpring) {
        followOffset.set(IDLE_FOLLOW_OFFSET);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
      }
      if (isAndroid && current > previous) {
        // Native may have applied this resize already. The old measured
        // edge keeps that progress from masking actual message growth.
        const offset = Math.max(0, scrollOffset.get());
        const beforeResize = Math.min(offset, measureLiveEdge(previous) ?? offset);
        scheduleOnRN(stickToBottomIfFollowing, beforeResize - previous);
      } else if (hadActiveSpring) {
        scheduleOnRN(stickToBottomIfFollowing);
      }
    },
  );

  const saveScrollAnchor = useCallback(
    (immediate = false, scrollEventOffset?: number) => {
      const current = inputsRef.current;
      if (suppressSaveRef.current || !current.dataKey) {
        return;
      }

      const now = Date.now();
      if (!immediate && now - lastAnchorSampleAtRef.current < ANCHOR_SAMPLE_INTERVAL_MS) return;

      let anchor: TranscriptAnchor;
      if (follow.isFollowing()) {
        anchor = null;
      } else {
        const state = current.listRef.current?.getState();
        if (!state || state.start < 0) {
          return;
        }

        anchor = computeScrollAnchor({
          getKeyAtIndex: (index) => current.messages[index]?.id ?? null,
          getOffsetAtIndex: (index) => state.positionAtIndex(index),
          scrollOffset: state.scroll,
          topIndex: state.start,
        });
      }
      lastAnchorSampleAtRef.current = now;
      lastScrollOffsetYRef.current = scrollEventOffset ?? null;
      const observed = { anchor, dataKey: current.dataKey };
      observedScrollAnchorRef.current = observed;
      if (isPersisted(observed)) return;

      if (!immediate && now - lastSaveAtRef.current < SAVE_THROTTLE_MS) {
        return;
      }
      lastSaveAtRef.current = now;
      persistAnchor(observed);
    },
    [follow, isPersisted, persistAnchor],
  );
  const saveFinalScrollAnchor = useCallback(() => saveScrollAnchor(true), [saveScrollAnchor]);

  useLayoutEffect(() => {
    const previousListInstance = activeListInstanceRef.current;
    if (previousListInstance === listInstance) {
      inputsRef.current = inputs;
      return;
    }

    flushObservedScrollAnchor(previousListInstance.dataKey);
    cancelScheduledStick();
    cancelKeyboardDismissFallback();
    activeListInstanceRef.current = listInstance;
    inputsRef.current = inputs;
    didRestoreRef.current = false;
    suppressSaveRef.current = true;
    lastSaveAtRef.current = 0;
    lastAnchorSampleAtRef.current = -Infinity;
    restoreGenerationRef.current += 1;
    // Native momentum callbacks from the outgoing dataset may arrive after the
    // new props commit. They no longer own this controller generation.
    cancelDragSettle();
    isMomentumScrollingRef.current = false;
    userInteractionGenerationRef.current = null;
    observedScrollAnchorRef.current = null;
    lastPersistedAnchorRef.current = null;
    lastScrollOffsetYRef.current = null;
    if (sendFrameRef.current !== null) {
      cancelAnimationFrame(sendFrameRef.current);
      sendFrameRef.current = null;
    }
    liveEdgeScrollCountRef.current = 0;
    processedEnteringMessageIdRef.current = inputs.enteringMessageId;
    pendingEnteringMessageIdRef.current = undefined;
    follow.enterReading('navigation');
  }, [
    cancelDragSettle,
    cancelKeyboardDismissFallback,
    cancelScheduledStick,
    flushObservedScrollAnchor,
    follow,
    inputs,
    listInstance,
  ]);

  const scheduleLocalSendScroll = useCallback(
    (messageId: string, options?: { ignorePendingDismiss?: boolean }) => {
      const newIntent = pendingEnteringMessageIdRef.current !== messageId;
      pendingEnteringMessageIdRef.current = messageId;
      if (sendFrameRef.current !== null) {
        cancelAnimationFrame(sendFrameRef.current);
        sendFrameRef.current = null;
      }
      const current = inputsRef.current;
      // Send intent precedes the transcript update. Keep the reader's position
      // until the target exists, unless navigation must first load the live edge.
      if (
        !current.onReturnToLatest &&
        !current.messages.some((message) => message.id === messageId)
      ) {
        // Earlier rows can still grow before this send arrives. Give each
        // intent one bounded window, even if the row never materializes.
        if (newIntent) {
          cancelKeyboardDismissFallback();
          if (!follow.isFollowing() || isKeyboardTransitioning.get()) return false;
          if (getDismissingLift(current) > 0) {
            // Replace the previous stream target, including work already queued
            // on the UI thread. Recheck growth that had no chance to settle.
            cancelScheduledStick();
            scheduleKeyboardDismissRecovery();
            scheduleStickToBottom();
          } else if (pendingStickRef.current) {
            // A send can own the only correction after layout or keyboard dismissal.
            scheduleStickToBottom({ reason: 'local-send' });
          }
        }
        return false;
      }
      if (isKeyboardTransitioning.get()) {
        cancelKeyboardDismissFallback();
        return true;
      }
      const awaitingDismiss =
        !options?.ignorePendingDismiss && Boolean(current.isKeyboardDismissPending?.get());
      if (awaitingDismiss) {
        if (keyboardDismissFallbackRef.current?.waitingMessageId !== messageId) {
          cancelKeyboardDismissFallback();
          cancelScheduledStick(true);
          const generation = restoreGenerationRef.current;
          const timer = setTimeout(() => {
            keyboardDismissFallbackRef.current = null;
            if (
              generation !== restoreGenerationRef.current ||
              pendingEnteringMessageIdRef.current !== messageId ||
              isKeyboardTransitioning.get()
            ) {
              return;
            }
            scheduleLocalSendScrollRef.current(messageId, { ignorePendingDismiss: true });
          }, KEYBOARD_DISMISS_WAIT_FALLBACK_MS);
          keyboardDismissFallbackRef.current = { timer, waitingMessageId: messageId };
          // A dismissal can interrupt a spring after its frame has run. Keep
          // the correction pending even if the timer expires before the next send.
          if (follow.isFollowing()) scheduleStickToBottom();
        }
        return true;
      }
      cancelKeyboardDismissFallback();
      processedEnteringMessageIdRef.current = messageId;
      clearStoredAnchor();
      // A queued send can still be replaced. Keep the resize baseline and allow
      // in-flight motion to finish until scrollToLiveEdge takes ownership.
      deferScheduledStick();

      const generation = restoreGenerationRef.current;
      sendFrameRef.current = requestAnimationFrame(() => {
        sendFrameRef.current = null;
        if (
          generation !== restoreGenerationRef.current ||
          pendingEnteringMessageIdRef.current !== messageId
        ) {
          return;
        }
        // Keyboard dismissal can start after this frame was queued.
        if (isKeyboardTransitioning.get()) {
          return;
        }
        if (
          !options?.ignorePendingDismiss &&
          Boolean(inputsRef.current.isKeyboardDismissPending?.get())
        ) {
          scheduleLocalSendScrollRef.current(messageId);
          return;
        }
        pendingEnteringMessageIdRef.current = undefined;
        void scrollToLiveEdge('local-send', { animated: true });
      });
      return true;
    },
    [
      cancelKeyboardDismissFallback,
      cancelScheduledStick,
      clearStoredAnchor,
      deferScheduledStick,
      follow,
      isKeyboardTransitioning,
      scheduleKeyboardDismissRecovery,
      scheduleStickToBottom,
      scrollToLiveEdge,
    ],
  );

  useLayoutEffect(() => {
    scheduleLocalSendScrollRef.current = scheduleLocalSendScroll;
  }, [scheduleLocalSendScroll]);

  const handleKeyboardEnd = useCallback(() => {
    cancelKeyboardDismissFallback();
    // The pre-resize offset included the old keyboard lift. Keep the pending
    // correction, but don't count that lift toward a later message's growth.
    if (pendingStickRef.current) pendingStickRef.current.offsetWithoutAccessory = undefined;
    const pendingMessageId = pendingEnteringMessageIdRef.current;
    const sendQueued =
      pendingMessageId &&
      didRestoreRef.current &&
      scheduleLocalSendScroll(pendingMessageId, { ignorePendingDismiss: true });
    // Keep the correction if another intent replaces the send before its frame.
    if (follow.isFollowing()) {
      scheduleStickToBottom();
    } else if (!sendQueued) {
      saveScrollAnchor(true);
    }
  }, [
    cancelKeyboardDismissFallback,
    follow,
    saveScrollAnchor,
    scheduleLocalSendScroll,
    scheduleStickToBottom,
  ]);

  // The native keyboard adapter owns scrolling during its animation. A send
  // waiting for dismissal takes precedence over the ordinary layout correction.
  useGenericKeyboardHandler(
    {
      onStart: () => {
        'worklet';
        followOffset.set(IDLE_FOLLOW_OFFSET);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
        isKeyboardTransitioning.set(true);
        scheduleOnRN(cancelKeyboardDismissFallback);
      },
      onInteractive: () => {
        'worklet';
        followOffset.set(IDLE_FOLLOW_OFFSET);
        lastAppliedFollowOffset.set(IDLE_FOLLOW_OFFSET);
        isKeyboardTransitioning.set(true);
        scheduleOnRN(cancelKeyboardDismissFallback);
      },
      onEnd: () => {
        'worklet';
        isKeyboardTransitioning.set(false);
        scheduleOnRN(handleKeyboardEnd);
      },
    },
    [
      cancelKeyboardDismissFallback,
      followOffset,
      handleKeyboardEnd,
      isKeyboardTransitioning,
      lastAppliedFollowOffset,
    ],
  );

  const reportReadyAfterRestore = useCallback(
    (generation: number, shouldReportReady = true, restoredMessageId?: string) => {
      if (generation !== restoreGenerationRef.current) {
        return;
      }
      if (readyFrameRef.current !== null) {
        cancelAnimationFrame(readyFrameRef.current);
      }
      readyFrameRef.current = requestAnimationFrame(() => {
        readyFrameRef.current = null;
        if (generation !== restoreGenerationRef.current) {
          return;
        }

        suppressSaveRef.current = false;
        const current = inputsRef.current;
        if (
          restoredMessageId &&
          current.dataKey &&
          current.initialLayoutReady &&
          current.messages.some((message) => message.id === restoredMessageId)
        )
          current.onTargetRestored?.({ dataKey: current.dataKey, messageId: restoredMessageId });
        if (shouldReportReady) current.onReady?.();
        const pendingMessageId = pendingEnteringMessageIdRef.current;
        if (pendingMessageId) {
          scheduleLocalSendScroll(pendingMessageId);
        }
      });
    },
    [scheduleLocalSendScroll],
  );

  const attemptRestore = useCallback(() => {
    const current = inputsRef.current;
    if (didRestoreRef.current || !current.initialLayoutReady) {
      return;
    }

    const generation = restoreGenerationRef.current;
    if (current.messages.length === 0) {
      // A settled empty window may never lay out a row or emit onLoad.
      didRestoreRef.current = true;
      follow.enterFollowing('restored-bottom');
      reportReadyAfterRestore(generation);
      return;
    }

    const list = current.listRef.current;
    if (!list || loadedListInstanceRef.current !== activeListInstanceRef.current) return;

    didRestoreRef.current = true;
    const pendingMessageId = pendingEnteringMessageIdRef.current;
    if (!current.dataKey && !pendingMessageId) {
      // Stateless consumers use LegendList's initialScrollAtEnd bootstrap so
      // their first visible frame is already correct. The controller adopts
      // following mode without issuing a second initial scroll.
      follow.enterFollowing('restored-bottom');
      reportReadyAfterRestore(generation);
      return;
    }

    const explicitTarget = current.initialScrollTarget;
    const saved =
      pendingMessageId || explicitTarget === 'end'
        ? null
        : explicitTarget
          ? { key: explicitTarget.messageId, offset: -current.contentTopInset }
          : current.dataKey
            ? current.memory?.read(current.dataKey)
            : null;
    if (
      current.onTargetRestored &&
      explicitTarget &&
      explicitTarget !== 'end' &&
      !current.messages.some((message) => message.id === explicitTarget.messageId)
    ) {
      reportReadyAfterRestore(generation);
      return;
    }
    const target = resolveRestoreTarget(
      saved,
      (key) => current.messages.findIndex((message) => message.id === key),
      current.messages.length - 1,
    );

    let restore: Promise<void>;
    if (target.align === 'start') {
      follow.enterReading('restored-anchor');
      restore = list.scrollToIndex({
        animated: false,
        index: target.index,
        viewOffset: -target.offset,
        viewPosition: 0,
      });
      if (typeof explicitTarget === 'object' && explicitTarget.match) {
        const { match, messageId } = explicitTarget;
        // The first scroll mounts the row. Refine its position under the same history cover,
        // before reporting ready, and never chase a measurement after a drag or a window change.
        restore = restore.then(async () => {
          const row = searchTargetRef.current;
          const width = viewportRef.current.width;
          const isCurrent = () =>
            generation === restoreGenerationRef.current &&
            row === searchTargetRef.current &&
            inputsRef.current.listRef.current === list &&
            width === viewportRef.current.width &&
            !pendingEnteringMessageIdRef.current;
          if (!row || !isCurrent()) return;
          const rects = await row.locate(match).catch(() => undefined);
          const hit = rects?.[0];
          if (!rects || !hit || !isCurrent()) return;
          const latest = inputsRef.current;
          const index = latest.messages.findIndex((item) => item.id === messageId);
          if (index < 0) return;
          const state = list.getState();
          const viewOffset = getSearchViewOffset(
            hit.top,
            Math.max(state.sizeAtIndex(index), hit.top + hit.height),
            state.scrollLength - latest.contentTopInset - latest.visualBottomInset.get(),
            latest.contentTopInset,
          );
          if (viewOffset !== undefined) {
            await list.scrollToIndex({ animated: false, index, viewOffset, viewPosition: 0 });
          }
          if (isCurrent()) row.show(rects);
        });
      }
    } else {
      const enteringMessageId = pendingMessageId ?? current.enteringMessageId;
      if (enteringMessageId) {
        processedEnteringMessageIdRef.current = enteringMessageId;
        pendingEnteringMessageIdRef.current = undefined;
      }
      // Initial placement is hidden by the history cover. Android may not
      // emit an animation completion event when this target is already reached.
      restore = scrollToLiveEdge(enteringMessageId ? 'local-send' : 'restored-bottom', {
        animated: false,
      });
    }

    void restore.then(
      () =>
        reportReadyAfterRestore(
          generation,
          true,
          target.align === 'start' && explicitTarget && explicitTarget !== 'end'
            ? explicitTarget.messageId
            : undefined,
        ),
      () => reportReadyAfterRestore(generation),
    );
  }, [follow, reportReadyAfterRestore, scrollToLiveEdge]);

  useEffect(() => {
    attemptRestore();
  }, [attemptRestore, inputs.dataKey, inputs.initialLayoutReady, inputs.messages.length]);

  useEffect(() => {
    const enteringMessageId = inputs.enteringMessageId;
    if (!enteringMessageId || processedEnteringMessageIdRef.current === enteringMessageId) {
      return;
    }

    if (!didRestoreRef.current) {
      pendingEnteringMessageIdRef.current = enteringMessageId;
      attemptRestore();
      return;
    }

    scheduleLocalSendScroll(enteringMessageId);
  }, [attemptRestore, inputs.enteringMessageId, inputs.messages, scheduleLocalSendScroll]);

  const handleLoad = useCallback(() => {
    if (listInstance !== activeListInstanceRef.current) return;
    loadedListInstanceRef.current = listInstance;
    attemptRestore();
  }, [attemptRestore, listInstance]);

  const handleContentSizeChange = useCallback(() => {
    lastScrollOffsetYRef.current = null;
    stickToBottomIfFollowing();
  }, [stickToBottomIfFollowing]);

  // Height changes only move the live edge. A width change also reflows earlier messages, so
  // readers restore the last observed row and offset before native scroll updates replace it.
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      lastScrollOffsetYRef.current = null;
      const { height, width } = event.nativeEvent.layout;
      // LegendList retains the previous scrollLength at zero height. Resume
      // following on the next positive layout, not against that stale range.
      const viewport = viewportRef.current;
      viewport.collapsed = height <= 0;
      if (viewport.collapsed) {
        cancelScheduledStick();
        return;
      }
      const previousWidth = viewport.width;
      if (previousWidth && width !== previousWidth) searchTargetRef.current?.clear();
      if (width > 0) viewport.width = width;
      stickToBottomIfFollowing();

      const observed = observedScrollAnchorRef.current;
      if (
        width <= 0 ||
        previousWidth === 0 ||
        width === previousWidth ||
        follow.isFollowing() ||
        !observed?.anchor ||
        observed.dataKey !== inputsRef.current.dataKey
      ) {
        return;
      }

      const generation = ++restoreGenerationRef.current;
      suppressSaveRef.current = true;
      if (resizeFrameRef.current !== null) cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        if (generation !== restoreGenerationRef.current) return;
        if (follow.isFollowing()) {
          reportReadyAfterRestore(generation, false);
          return;
        }
        const current = inputsRef.current;
        const list = current.listRef.current;
        const target = resolveRestoreTarget(
          observed.anchor,
          (key) => current.messages.findIndex((message) => message.id === key),
          current.messages.length - 1,
        );
        const complete = () => reportReadyAfterRestore(generation, false);
        if (!list || target.align !== 'start') {
          complete();
          return;
        }
        void list
          .scrollToIndex({
            animated: false,
            index: target.index,
            viewOffset: -target.offset,
            viewPosition: 0,
          })
          .then(complete, complete);
      });
    },
    [cancelScheduledStick, follow, reportReadyAfterRestore, stickToBottomIfFollowing],
  );

  const enterReadingForUser = useCallback(
    (reason: ReadingReason) => {
      searchTargetRef.current?.clear();
      dockDrag.current = null;
      lastScrollOffsetYRef.current = null;
      lastAnchorSampleAtRef.current = -Infinity;
      cancelDragSettle();
      cancelKeyboardDismissFallback();
      cancelScheduledStick();
      if (pendingEnteringMessageIdRef.current) {
        processedEnteringMessageIdRef.current = pendingEnteringMessageIdRef.current;
        pendingEnteringMessageIdRef.current = undefined;
      }
      follow.enterReading(reason);
      if (suppressSaveRef.current) {
        // A committed interaction outranks initial placement and width restoration. Invalidate
        // any pending restore completion, reveal the list, and let MVCP preserve
        // the position when late history arrives.
        didRestoreRef.current = true;
        restoreGenerationRef.current += 1;
        suppressSaveRef.current = false;
        reportReadyAfterRestore(restoreGenerationRef.current);
      }
    },
    [
      cancelDragSettle,
      cancelKeyboardDismissFallback,
      cancelScheduledStick,
      follow,
      reportReadyAfterRestore,
    ],
  );

  const handleDisclosureToggle = useCallback(() => {
    enterReadingForUser('user-toggled-disclosure');
  }, [enterReadingForUser]);

  const scrollToMessage = useCallback(
    async (messageId: string) => {
      const current = inputsRef.current;
      const list = current.listRef.current;
      if (!list || !current.initialLayoutReady || !didRestoreRef.current || suppressSaveRef.current)
        return false;
      const index = current.messages.findIndex((message) => message.id === messageId);
      if (index < 0) return false;
      const generation = restoreGenerationRef.current;
      enterReadingForUser('navigation');
      try {
        await list.scrollToIndex({
          index,
          animated: false,
          viewOffset: current.contentTopInset,
          viewPosition: 0,
        });
      } catch {
        return false;
      }
      return (
        generation === restoreGenerationRef.current &&
        inputsRef.current.messages.some((message) => message.id === messageId)
      );
    },
    [enterReadingForUser],
  );

  const finishUserScroll = useCallback(() => {
    dockDrag.current = null;
    lastScrollOffsetYRef.current = null;
    const state = inputsRef.current.listRef.current?.getState();
    // LegendList's isAtEnd excludes the keyboard inset from its edge check.
    const isAtEnd =
      state && isMessageListAtBottom(state.scroll, state.contentLength, state.scrollLength);
    if (isAtEnd && !inputsRef.current.hasNewerMessages) {
      follow.enterFollowing('user-reached-bottom');
      clearStoredAnchor();
    } else {
      follow.enterReading('user-scrolled-up');
    }
    saveScrollAnchor(true);
  }, [clearStoredAnchor, follow, saveScrollAnchor]);

  const handleScrollBeginDrag = useCallback(
    (event?: NativeSyntheticEvent<NativeScrollEvent>) => {
      enterReadingForUser('user-scrolled-up');
      if (readingActions && event) {
        const { contentInset, contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        const contentHeight = contentSize.height + contentInset.bottom;
        dockDrag.current = {
          offset: Math.max(0, Math.min(contentHeight - layoutMeasurement.height, contentOffset.y)),
          contentHeight,
          travel: 0,
        };
      }
      isMomentumScrollingRef.current = false;
      userInteractionGenerationRef.current = restoreGenerationRef.current;
    },
    [enterReadingForUser, readingActions],
  );

  const handleScrollEndDrag = useCallback(() => {
    const generation = restoreGenerationRef.current;
    if (userInteractionGenerationRef.current !== generation) return;
    saveScrollAnchor(true);
    if (isMomentumScrollingRef.current) return;

    // Native momentum can begin after drag release on either platform. Keep reading
    // until it takes ownership or a frame confirms the release had no momentum.
    cancelDragSettle();
    dragSettleFrameRef.current = requestAnimationFrame(() => {
      dragSettleFrameRef.current = null;
      if (
        generation !== restoreGenerationRef.current ||
        userInteractionGenerationRef.current !== generation
      ) {
        return;
      }
      finishUserScroll();
    });
  }, [cancelDragSettle, finishUserScroll, saveScrollAnchor]);

  const handleMomentumScrollBegin = useCallback(() => {
    if (userInteractionGenerationRef.current !== restoreGenerationRef.current) {
      return;
    }
    cancelDragSettle();
    cancelScheduledStick();
    follow.enterReading('user-scrolled-up');
    isMomentumScrollingRef.current = true;
  }, [cancelDragSettle, cancelScheduledStick, follow]);

  const handleMomentumScrollEnd = useCallback(() => {
    if (
      !isMomentumScrollingRef.current ||
      userInteractionGenerationRef.current !== restoreGenerationRef.current
    ) {
      return;
    }
    isMomentumScrollingRef.current = false;
    userInteractionGenerationRef.current = null;
    finishUserScroll();
  }, [finishUserScroll]);

  const handleTouchStart = useCallback(() => {
    if (isMomentumScrollingRef.current) {
      enterReadingForUser('user-scrolled-up');
    }
  }, [enterReadingForUser]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { dataKey } = inputsRef.current;
      if (suppressSaveRef.current || !dataKey) return;

      const offset = event.nativeEvent.contentOffset.y;
      if (follow.isFollowing()) {
        const observed = observedScrollAnchorRef.current;
        if (observed?.dataKey === dataKey && observed.anchor === null && isPersisted(observed))
          return;
      } else if (offset === lastScrollOffsetYRef.current) return;
      if (isKeyboardTransitioning.get()) {
        dockDrag.current = null;
        return;
      }
      if (
        readingActions &&
        dockDrag.current &&
        !follow.isFollowing() &&
        userInteractionGenerationRef.current === restoreGenerationRef.current
      ) {
        // The event already includes this frame's scroll geometry. Leave the more
        // expensive list snapshot to the existing throttled anchor sampler.
        const { contentInset, contentSize, layoutMeasurement } = event.nativeEvent;
        const collapse = trackReadingDockDrag(
          dockDrag.current,
          offset,
          contentSize.height + contentInset.bottom,
          layoutMeasurement.height,
          inputsRef.current.hasNewerMessages,
        );
        if (collapse === true) readingActions.requestCollapse();
        else if (collapse === false) readingActions.expand();
      }
      saveScrollAnchor(false, offset);
    },
    [follow, isKeyboardTransitioning, isPersisted, readingActions, saveScrollAnchor],
  );

  const handleScrollToEnd = useCallback(() => {
    void scrollToLiveEdge('scroll-to-bottom', { animated: true });
  }, [scrollToLiveEdge]);

  useEffect(() => {
    return () => {
      cancelKeyboardDismissFallback();
      saveScrollAnchor(true);
      flushObservedScrollAnchor(activeListInstanceRef.current.dataKey);
      restoreGenerationRef.current += 1;
      cancelDragSettle();
      cancelScheduledStick();
      for (const frame of [readyFrameRef, sendFrameRef, resizeFrameRef]) {
        if (frame.current !== null) {
          cancelAnimationFrame(frame.current);
          frame.current = null;
        }
      }
    };
  }, [
    cancelDragSettle,
    cancelKeyboardDismissFallback,
    cancelScheduledStick,
    flushObservedScrollAnchor,
    saveScrollAnchor,
  ]);

  return {
    handleContentSizeChange,
    handleDisclosureToggle,
    handleLayout,
    handleLoad,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd,
    handleScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleScrollToEnd,
    handleTouchStart,
    isFollowing: isFollowingForRender,
    isKeyboardTransitioning,
    saveFinalScrollAnchor,
    scrollOffset,
    scrollToMessage,
    searchTargetRef,
  };
}
