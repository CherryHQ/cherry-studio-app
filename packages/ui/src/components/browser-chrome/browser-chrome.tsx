import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../haptics';
import { KeyboardSpacer } from '../../layout/keyboard-spacer';
import { useAmbientMotion } from '../../motion-preferences';
import { ambientMotion, easing } from '../../motion/tokens';
import { cn } from '../../utils';
import { Input } from '../input';
import { TactilePressable } from '../tactile-pressable';
import type {
  BrowserChromeOmniBarProps,
  BrowserChromeQuickDialItem,
  BrowserChromeShellProps,
  BrowserChromeStartPageProps,
  BrowserChromeTabGridProps,
  BrowserChromeTakeoverBanner,
  BrowserChromeToolbarProps,
} from './browser-chrome.types';

const LOADING_PILL_RATIO = 0.36;

/** Razor-thin 2px top progress hairline rendered ONLY while a web page is actively loading. */
function LoadingBar({ active, label }: { active: boolean; label: string }) {
  const canAnimate = useAmbientMotion(active);
  const [trackWidth, setTrackWidth] = useState(0);
  const pillWidth = Math.max(72, Math.round(trackWidth * LOADING_PILL_RATIO));
  const offset = useSharedValue(-pillWidth);

  useEffect(() => {
    if (!active || trackWidth <= 0) {
      cancelAnimation(offset);
      return;
    }
    if (!canAnimate) {
      cancelAnimation(offset);
      offset.value = (trackWidth - pillWidth) / 2;
      return;
    }
    offset.value = -pillWidth;
    offset.value = withRepeat(
      withTiming(trackWidth, {
        duration: ambientMotion.pulseDuration,
        easing: easing.inOut,
      }),
      -1,
      false,
      undefined,
      ReduceMotion.Never,
    );
    return () => cancelAnimation(offset);
  }, [active, canAnimate, offset, pillWidth, trackWidth]);

  const animatedPillStyle = useAnimatedStyle(() => ({
    opacity: canAnimate ? 1 : 0.72,
    transform: [{ translateX: offset.value }],
  }));

  if (!active) return null;

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      className="h-0.5 w-full overflow-hidden bg-secondary"
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      testID="browser-loading-hairline"
    >
      {trackWidth > 0 ? (
        <Animated.View
          className="h-full rounded-full bg-foreground"
          style={[{ width: pillWidth }, animatedPillStyle]}
        />
      ) : null}
    </View>
  );
}

/** Floating Agent takeover assist pill rendered above the Omni-bar ONLY when takeover is active. */
function TakeoverAssistBar({ banner }: { banner: BrowserChromeTakeoverBanner }) {
  return (
    <TactilePressable
      accessibilityLabel={`${banner.title} ${banner.actionLabel}`}
      accessibilityRole="button"
      className="mb-2"
      contentClassName="flex-row items-center justify-between gap-2 rounded-full bg-warning-subtle px-3.5 py-2"
      onPress={() => {
        haptics.light();
        banner.onPress();
      }}
      testID="browser-takeover-assist-bar"
    >
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <ShieldIcon className="size-4 shrink-0 text-warning-subtle-foreground" />
        <Text
          className="min-w-0 flex-1 text-xs font-medium text-warning-subtle-foreground"
          numberOfLines={1}
        >
          {banner.title}
        </Text>
      </View>
      <Text className="shrink-0 text-xs font-semibold text-warning-subtle-foreground">
        {banner.actionLabel}
      </Text>
    </TactilePressable>
  );
}

/** Safari / Arc-style bottom floating pill Omni-bar with AA site settings, centered host, & reload. */
function OmniBar({
  hostname,
  isDesktopUa,
  isLoading,
  isSecure,
  isStartPage,
  labels,
  onOpenPageSettings,
  onReload,
  onStop,
  onSubmitUrl,
  rawUrl,
}: BrowserChromeOmniBarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const handleBeginEdit = () => {
    haptics.selection();
    setDraft(isStartPage ? '' : rawUrl);
    setEditing(true);
  };

  const handleSubmit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed) onSubmitUrl(trimmed);
  };

  if (editing) {
    return (
      <View
        className="min-h-11 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1"
        testID="browser-omnibar-editing"
      >
        <View className="min-w-0 flex-1">
          <Input
            accessibilityLabel={labels.addressPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            className="min-h-9 px-1 py-1 text-sm text-foreground"
            keyboardType="url"
            onChangeText={setDraft}
            onSubmitEditing={handleSubmit}
            placeholder={labels.addressPlaceholder}
            returnKeyType="go"
            selectTextOnFocus
            testID="browser-address-input"
            value={draft}
            variant="bare"
          />
        </View>
        {draft.length > 0 ? (
          <TactilePressable
            accessibilityLabel={labels.clear}
            accessibilityRole="button"
            contentClassName="size-7 items-center justify-center rounded-full bg-secondary"
            hitSlop={6}
            onPress={() => {
              haptics.selection();
              setDraft('');
            }}
            testID="browser-address-clear"
          >
            <XIcon className="size-3.5 text-muted-foreground" />
          </TactilePressable>
        ) : null}
        <TactilePressable
          accessibilityLabel={labels.cancel}
          accessibilityRole="button"
          contentClassName="px-2 py-1"
          hitSlop={6}
          onPress={() => {
            haptics.selection();
            setEditing(false);
          }}
          testID="browser-address-cancel"
        >
          <Text className="text-xs font-medium text-muted-foreground">{labels.cancel}</Text>
        </TactilePressable>
      </View>
    );
  }

  return (
    <View
      className="min-h-11 flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-1.5 py-1"
      testID="browser-omnibar"
    >
      <TactilePressable
        accessibilityLabel={labels.pageSettings}
        accessibilityRole="button"
        contentClassName={cn(
          'min-h-9 min-w-9 items-center justify-center rounded-full px-2',
          isDesktopUa && 'bg-secondary',
        )}
        hitSlop={4}
        onPress={() => {
          haptics.selection();
          onOpenPageSettings();
        }}
        testID="browser-aa-button"
      >
        <Text className="text-xs font-semibold tracking-tight text-foreground">AA</Text>
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={isStartPage ? labels.addressPlaceholder : hostname}
        accessibilityRole="button"
        className="min-w-0 flex-1"
        contentClassName="min-h-9 flex-row items-center justify-center gap-1.5 px-2"
        onPress={handleBeginEdit}
        testID="browser-omnibar-display"
      >
        {!isStartPage && isSecure ? (
          <LockIcon className="size-3 shrink-0 text-muted-foreground" />
        ) : null}
        <Text
          className={cn(
            'shrink text-sm',
            isStartPage ? 'text-muted-foreground' : 'font-medium text-foreground',
          )}
          numberOfLines={1}
        >
          {isStartPage ? labels.addressPlaceholder : hostname}
        </Text>
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={isLoading && onStop ? labels.stop : labels.reload}
        accessibilityRole="button"
        contentClassName={cn(
          'min-h-9 min-w-9 items-center justify-center rounded-full',
          isStartPage && 'opacity-30',
        )}
        disabled={isStartPage}
        hitSlop={4}
        onPress={() => {
          haptics.selection();
          if (isLoading && onStop) {
            onStop();
          } else {
            onReload();
          }
        }}
        testID="browser-reload-button"
      >
        {isLoading && onStop ? (
          <XIcon className="size-4 text-foreground" />
        ) : (
          <RefreshCwIcon className="size-4 text-foreground" />
        )}
      </TactilePressable>
    </View>
  );
}

/** Classic 5-slot thumb-zone mobile browser toolbar: ←, →, ✦, [N], ··· */
function BottomToolbar({
  canGoBack,
  canGoForward,
  hasSignedInChannel,
  labels,
  onBack,
  onForward,
  onOpenChannels,
  onOpenMore,
  onOpenTabs,
  tabCount,
}: BrowserChromeToolbarProps) {
  const displayCount = tabCount > 99 ? '99+' : String(tabCount);

  return (
    <View className="flex-row items-center justify-between pt-1.5" testID="browser-bottom-toolbar">
      <TactilePressable
        accessibilityLabel={labels.back}
        accessibilityRole="button"
        contentClassName={cn(
          'min-h-11 min-w-11 items-center justify-center',
          !canGoBack && 'opacity-30',
        )}
        disabled={!canGoBack}
        onPress={() => {
          haptics.selection();
          onBack();
        }}
        testID="browser-back-button"
      >
        <ChevronLeftIcon className="size-5 text-foreground" />
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={labels.forward}
        accessibilityRole="button"
        contentClassName={cn(
          'min-h-11 min-w-11 items-center justify-center',
          !canGoForward && 'opacity-30',
        )}
        disabled={!canGoForward}
        onPress={() => {
          haptics.selection();
          onForward();
        }}
        testID="browser-forward-button"
      >
        <ChevronRightIcon className="size-5 text-foreground" />
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={labels.channels}
        accessibilityRole="button"
        contentClassName="min-h-11 min-w-11 items-center justify-center"
        onPress={() => {
          haptics.selection();
          onOpenChannels();
        }}
        testID="browser-channels-button"
      >
        <View className="relative items-center justify-center">
          <SparklesIcon className="size-5 text-foreground" />
          {hasSignedInChannel ? (
            <View
              className="absolute -top-0.5 -right-1 size-2 rounded-full border border-background bg-success"
              testID="browser-channels-signed-in-dot"
            />
          ) : null}
        </View>
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={labels.tabs}
        accessibilityRole="button"
        contentClassName="min-h-11 min-w-11 items-center justify-center"
        onPress={() => {
          haptics.selection();
          onOpenTabs();
        }}
        testID="browser-tabs-button"
      >
        <View
          className="h-5.5 min-w-5.5 items-center justify-center rounded-md border-[1.5px] border-foreground px-1"
          testID="browser-tab-count-badge"
        >
          <Text className="text-[11px] font-semibold tabular-nums text-foreground">
            {displayCount}
          </Text>
        </View>
      </TactilePressable>

      <TactilePressable
        accessibilityLabel={labels.more}
        accessibilityRole="button"
        contentClassName="min-h-11 min-w-11 items-center justify-center"
        onPress={() => {
          haptics.selection();
          onOpenMore();
        }}
        testID="browser-more-button"
      >
        <EllipsisIcon className="size-5 text-foreground" />
      </TactilePressable>
    </View>
  );
}

/** Edge-to-edge full-bleed mobile browser frame with top loading hairline and thumb-zone dock. */
function Shell({
  bottomClearance = 0,
  children,
  loading,
  loadingLabel,
  omniBar,
  takeoverBanner,
  toolbar,
}: BrowserChromeShellProps) {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, 8) + bottomClearance;

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <LoadingBar active={loading} label={loadingLabel} />
      <View className="min-h-0 flex-1">{children}</View>
      <View
        className="border-t border-border-subtle bg-background px-3 pt-2"
        style={{ paddingBottom: bottomPadding }}
      >
        {takeoverBanner ? <TakeoverAssistBar banner={takeoverBanner} /> : null}
        <OmniBar key={omniBar.navigationKey} {...omniBar} />
        <BottomToolbar {...toolbar} />
      </View>
      <KeyboardSpacer bottomInset={bottomPadding} />
    </View>
  );
}

function QuickDialGrid({
  items,
  onSelectItem,
  title,
}: {
  title: string;
  items: readonly BrowserChromeQuickDialItem[];
  onSelectItem: (item: BrowserChromeQuickDialItem) => void;
}) {
  return (
    <View className="gap-3">
      <Text className="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </Text>
      <View className="flex-row flex-wrap -mx-1">
        {items.map((item) => (
          <View key={item.id} className="w-1/4 px-1 pb-4">
            <TactilePressable
              accessibilityLabel={item.title}
              accessibilityRole="button"
              contentClassName="items-center gap-2"
              onPress={() => {
                haptics.selection();
                onSelectItem(item);
              }}
              testID={`browser-quickdial-${item.id}`}
            >
              <View className="relative size-13 items-center justify-center rounded-2xl border border-border-subtle bg-card">
                <Text className="text-base font-semibold text-foreground">{item.monogram}</Text>
                {item.signedIn ? (
                  <View
                    className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-success"
                    testID={`browser-quickdial-signed-in-${item.id}`}
                  />
                ) : null}
              </View>
              <Text className="text-center text-xs text-foreground" numberOfLines={1}>
                {item.title}
              </Text>
            </TactilePressable>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Authentic mobile browser Start Page with subtle close action and 4-column Quick-Dial grid. */
function StartPage({
  bookmarksTitle,
  closeLabel,
  onCloseBrowser,
  onSelectItem,
  quickDialItems,
  quickDialTitle,
  savedBookmarks,
  title,
}: BrowserChromeStartPageProps) {
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="gap-7 px-4 pt-4 pb-8"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID="browser-start-page"
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-2xl font-semibold tracking-tight text-foreground">{title}</Text>
        <TactilePressable
          accessibilityLabel={closeLabel}
          accessibilityRole="button"
          contentClassName="size-9 items-center justify-center rounded-full bg-secondary"
          hitSlop={6}
          onPress={() => {
            haptics.light();
            onCloseBrowser();
          }}
          testID="browser-start-close-button"
        >
          <XIcon className="size-4 text-foreground" />
        </TactilePressable>
      </View>

      <QuickDialGrid items={quickDialItems} onSelectItem={onSelectItem} title={quickDialTitle} />

      {savedBookmarks.length > 0 ? (
        <QuickDialGrid items={savedBookmarks} onSelectItem={onSelectItem} title={bookmarksTitle} />
      ) : null}
    </ScrollView>
  );
}

/** 2-column visual multi-tab card grid replacing plain list rows inside the Tab Switcher sheet. */
function TabGrid({ labels, onCloseTab, onSelectTab, tabs }: BrowserChromeTabGridProps) {
  return (
    <View className="flex-row flex-wrap -mx-1.5" testID="browser-tab-grid">
      {tabs.map((tab) => {
        const displayTitle = tab.isStartPage ? labels.startPage : tab.title || tab.hostname;
        return (
          <View key={tab.id} className="w-1/2 px-1.5 pb-3">
            <View
              className={cn(
                'overflow-hidden rounded-2xl border bg-card',
                tab.isActive ? 'border-foreground' : 'border-border-subtle',
              )}
            >
              <View className="flex-row items-center justify-between gap-1.5 bg-secondary px-2.5 py-2">
                <TactilePressable
                  accessibilityLabel={displayTitle}
                  accessibilityRole="button"
                  className="min-w-0 flex-1"
                  contentClassName="flex-row items-center gap-1.5"
                  onPress={() => {
                    haptics.selection();
                    onSelectTab(tab.id);
                  }}
                  testID={`browser-tab-row-${tab.id}`}
                >
                  {tab.isSignedIn ? (
                    <View className="size-1.5 shrink-0 rounded-full bg-success" />
                  ) : null}
                  <Text
                    className="min-w-0 flex-1 text-xs font-medium text-foreground"
                    numberOfLines={1}
                  >
                    {displayTitle}
                  </Text>
                </TactilePressable>
                <TactilePressable
                  accessibilityLabel={labels.closeTab}
                  accessibilityRole="button"
                  contentClassName="size-6 items-center justify-center rounded-full"
                  hitSlop={6}
                  onPress={() => {
                    haptics.selection();
                    onCloseTab(tab.id);
                  }}
                  testID={`browser-tab-close-${tab.id}`}
                >
                  <XIcon className="size-3.5 text-muted-foreground" />
                </TactilePressable>
              </View>

              <TactilePressable
                accessibilityLabel={displayTitle}
                accessibilityRole="button"
                contentClassName="h-24 justify-between p-3"
                onPress={() => {
                  haptics.selection();
                  onSelectTab(tab.id);
                }}
              >
                <View className="flex-row items-center justify-between">
                  <View className="size-9 items-center justify-center rounded-xl bg-secondary">
                    {tab.isStartPage ? (
                      <GlobeIcon className="size-4 text-muted-foreground" />
                    ) : (
                      <Text className="text-sm font-semibold text-foreground">{tab.monogram}</Text>
                    )}
                  </View>
                  {tab.isDesktopUa ? (
                    <View className="rounded-md bg-secondary px-1.5 py-0.5">
                      <Text className="text-[10px] font-medium text-muted-foreground">
                        {labels.desktop}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View className="gap-0.5">
                  <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                    {tab.isStartPage ? labels.startPage : tab.hostname}
                  </Text>
                  {tab.isSignedIn ? (
                    <Text className="text-[10px] font-medium text-success" numberOfLines={1}>
                      {labels.signedIn}
                    </Text>
                  ) : null}
                </View>
              </TactilePressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

export const BrowserChrome = {
  Shell,
  StartPage,
  TabGrid,
};
