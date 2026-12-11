import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import {
  Button,
  Input,
  ScrollInteractionBoundary,
  Section,
  Sortable,
  useSortableScrollController,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { spring } from '@cherrystudio/ui/motion';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  type LayoutChangeEvent,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { BackendProvider, queryKeys, useBackendModule } from '@/frontend/data';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import {
  type Backend,
  ProviderAccountError,
  type ProviderAccountsModule,
  type ProviderAccountStatus,
} from '@/shared/contracts';
import type { ApiKeyEntry } from '@/shared/data/types/provider';

import {
  API_KEY_ERROR_LABELS,
  createApiKeyEntry,
  getApiKeyValidationError,
} from '../../apiService/utils/providerApiServiceApiKeys';
import { ProviderAccountSection } from '../../components/ProviderConfiguration/components/ProviderAccountSection';
import { ProviderAddressSection } from '../../components/ProviderConfiguration/components/ProviderAddressSection';
import { ProviderApiKeysSection } from '../../components/ProviderConfiguration/components/ProviderApiKeysSection';
import { ProviderVertexAuthSection } from '../../components/ProviderConfiguration/components/ProviderVertexAuthSection';
import {
  detectClipboardApiKeyCandidate,
  isProviderConfigurationReady,
} from '../utils/providerDetailAutoSync';

const COLLAPSED_SCALE = 0.94;
const COLLAPSED_TRANSLATE_Y = -8;
const MAX_DRAWER_SCROLL_HEIGHT = 420;

export type ProviderDetailConfigPanelProps = {
  inlineError?: string | null;
  isConfigured: boolean;
  isOpen: boolean;
  isVirtualPreset: boolean;
  onClose: () => void;
  onCredentialsCommitted: () => void;
  onEnsurePresetImported: () => Promise<unknown>;
  value: ProviderConfigurationValue | undefined;
};

/**
 * Unconfigured top setup card + configured inline dropdown drawer with real Reanimated spring
 * inhale-collapse (`0px` clip height, `scale: 1 -> 0.94`, `opacity: 1 -> 0`).
 *
 * Motion contract:
 * - Trigger: credential completion (inhale collapse into header) or header title tap (toggle).
 * - Physics: `spring.settle` (critically damped, zero overshoot) with Fabric-safe measured height
 *   clipping; releases to `'auto'` when settled open so inner error banners / OAuth prompts expand
 *   without clipping.
 * - Reduced motion: instant snap without spring.
 */
export function ProviderDetailConfigPanel({
  inlineError,
  isConfigured,
  isOpen,
  isVirtualPreset,
  onClose,
  onCredentialsCommitted,
  onEnsurePresetImported,
  value,
}: ProviderDetailConfigPanelProps) {
  const [virtualValue, setVirtualValue] = useState<ProviderConfigurationValue>();
  const nextVirtualValue = value ? (isVirtualPreset ? value : undefined) : virtualValue;
  if (virtualValue !== nextVirtualValue) {
    setVirtualValue(nextVirtualValue);
  }
  // Import can replace the virtual draft before the saved queries are ready. Keep the
  // editors mounted across that gap, especially an OAuth login already in progress.
  const drawerValue = value ?? (virtualValue && { ...virtualValue, isBusy: true });
  const [isCompletingSetup, setIsCompletingSetup] = useState(false);
  const [hasBeenConfigured, setHasBeenConfigured] = useState(isConfigured);
  if (isConfigured && !hasBeenConfigured) {
    setHasBeenConfigured(true);
  }
  const expanded = Boolean(drawerValue) && (!isConfigured || isOpen || isCompletingSetup);
  const reducedMotion = useReducedMotion();
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) {
    setMounted(true);
  }
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [isSettledOpen, setIsSettledOpen] = useState(() => expanded);
  if (!expanded && isSettledOpen) {
    setIsSettledOpen(false);
  } else if (!isConfigured && expanded && !isSettledOpen && !hasBeenConfigured) {
    // Open unconfigured setup cards directly at auto height on frame 1 so async saved/virtual
    // transitions never get caught in a 0px Fabric layout measurement race.
    setIsSettledOpen(true);
  }

  const clipHeight = useSharedValue(expanded ? 1 : 0);
  const isHeightControlled = useSharedValue(!isSettledOpen);
  const opacity = useSharedValue(isSettledOpen ? 1 : 0);
  const scale = useSharedValue(isSettledOpen ? 1 : COLLAPSED_SCALE);
  const translateY = useSharedValue(isSettledOpen ? 0 : COLLAPSED_TRANSLATE_Y);

  const measuredRef = useRef(0);
  const wasSettledOpenRef = useRef(isSettledOpen);
  const isMeasuringOpen = expanded && !isSettledOpen;

  useLayoutEffect(() => {
    let active = true;
    const finishOpen = () => {
      if (!active) return;
      setIsSettledOpen(true);
    };
    const finishClose = () => {
      if (!active) return;
      measuredRef.current = 0;
      setMounted(false);
      setMeasuredHeight(0);
    };

    if (!mounted) {
      isHeightControlled.set(true);
      clipHeight.set(0);
      opacity.set(0);
      scale.set(COLLAPSED_SCALE);
      translateY.set(COLLAPSED_TRANSLATE_Y);
      wasSettledOpenRef.current = false;
      return;
    }

    if (expanded) {
      if (isSettledOpen) {
        isHeightControlled.set(false);
        opacity.set(1);
        scale.set(1);
        translateY.set(0);
        wasSettledOpenRef.current = true;
        return;
      }
      const targetHeight = measuredHeight > 0 ? measuredHeight : measuredRef.current;
      if (targetHeight <= 0) return;

      if (reducedMotion) {
        clipHeight.set(targetHeight);
        opacity.set(1);
        scale.set(1);
        translateY.set(0);
        finishOpen();
      } else {
        isHeightControlled.set(true);
        opacity.set(withSpring(1, spring.settle));
        scale.set(withSpring(1, spring.settle));
        translateY.set(withSpring(0, spring.settle));
        clipHeight.set(
          withSpring(targetHeight, spring.settle, (finished) => {
            if (finished) scheduleOnRN(finishOpen);
          }),
        );
      }
      wasSettledOpenRef.current = false;
    } else {
      const startHeight = wasSettledOpenRef.current ? measuredRef.current : undefined;
      wasSettledOpenRef.current = false;
      if (reducedMotion) {
        isHeightControlled.set(true);
        clipHeight.set(0);
        opacity.set(0);
        scale.set(COLLAPSED_SCALE);
        translateY.set(COLLAPSED_TRANSLATE_Y);
        finishClose();
      } else {
        if (startHeight !== undefined && startHeight > 0) {
          clipHeight.set(startHeight);
        }
        isHeightControlled.set(true);
        opacity.set(withSpring(0, spring.settle));
        scale.set(withSpring(COLLAPSED_SCALE, spring.settle));
        translateY.set(withSpring(COLLAPSED_TRANSLATE_Y, spring.settle));
        clipHeight.set(
          withSpring(0, spring.settle, (finished) => {
            if (finished) scheduleOnRN(finishClose);
          }),
        );
      }
    }

    return () => {
      active = false;
    };
  }, [
    clipHeight,
    expanded,
    isHeightControlled,
    isSettledOpen,
    measuredHeight,
    mounted,
    opacity,
    reducedMotion,
    scale,
    translateY,
  ]);

  const clipStyle = useAnimatedStyle(
    () => ({
      height: isSettledOpen || !isHeightControlled.get() ? 'auto' : clipHeight.get(),
    }),
    [clipHeight, isHeightControlled, isSettledOpen],
  );

  const innerStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: translateY.get() }, { scale: scale.get() }],
  }));

  const handleMeasure = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.ceil(event.nativeEvent.layout.height);
      measuredRef.current = next;
      if (isMeasuringOpen) {
        setMeasuredHeight((previous) => (Math.abs(previous - next) <= 1 ? previous : next));
      }
    },
    [isMeasuringOpen],
  );

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      className="overflow-hidden"
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'auto' : 'none'}
      style={clipStyle}
      testID="provider-detail-config-panel"
    >
      {mounted && drawerValue ? (
        <View
          className={isMeasuringOpen ? 'absolute top-0 right-0 left-0' : undefined}
          onLayout={handleMeasure}
        >
          <Animated.View className="gap-3 px-4 pt-2 pb-3" style={innerStyle}>
            {inlineError ? <ConfigInlineErrorBanner message={inlineError} /> : null}
            <ConfigDrawer
              isConfigured={isConfigured}
              isOpen={isOpen}
              isVirtualPreset={isVirtualPreset}
              onClose={onClose}
              onCredentialsCommitted={onCredentialsCommitted}
              onEnsurePresetImported={onEnsurePresetImported}
              onSetupPendingChange={setIsCompletingSetup}
              value={isCompletingSetup ? { ...drawerValue, isBusy: true } : drawerValue}
            />
          </Animated.View>
        </View>
      ) : null}
    </Animated.View>
  );
}

function ConfigInlineErrorBanner({ message }: { message: string }) {
  return (
    <View
      className="flex-row items-center gap-2 rounded-xl border border-error-border bg-error-subtle px-3 py-2"
      testID="provider-detail-auth-error"
    >
      <CircleAlertIcon className="size-4 shrink-0 text-error-subtle-foreground" />
      <Text className="min-w-0 flex-1 text-sm text-error-subtle-foreground">{message}</Text>
    </View>
  );
}

function ConfigDrawer({
  isConfigured,
  isOpen,
  isVirtualPreset,
  onClose,
  onCredentialsCommitted,
  onEnsurePresetImported,
  onSetupPendingChange,
  value,
}: Omit<ProviderDetailConfigPanelProps, 'inlineError' | 'value'> & {
  onSetupPendingChange: (pending: boolean) => void;
  value: ProviderConfigurationValue;
}) {
  const { t } = useTranslation();
  const scroll = useSortableScrollController<ScrollViewInstance>();
  const { account, actions, address, apiKeys, vertexAuth } = value;

  const commitSetup = useCommittedCallback(() => {
    haptics.success();
    Keyboard.dismiss();
    onCredentialsCommitted();
  });

  async function saveSetup(save: () => Promise<boolean>, next: ProviderConfigurationValue) {
    if (!isConfigured) onSetupPendingChange(true);
    try {
      const saved = await save();
      if (saved && !isConfigured && isProviderConfigurationReady(next)) commitSetup();
      return saved;
    } finally {
      if (!isConfigured) onSetupPendingChange(false);
    }
  }

  // Virtual key, address, and Vertex actions already import and patch in sequence.
  const drawerValue: ProviderConfigurationValue = {
    ...value,
    actions: {
      ...actions,
      addApiKey: (entry) =>
        saveSetup(() => actions.addApiKey(entry), {
          ...value,
          apiKeys: [...(apiKeys ?? []), entry],
        }),
      updateApiKey: (id, updates) =>
        saveSetup(() => actions.updateApiKey(id, updates), {
          ...value,
          apiKeys:
            apiKeys?.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry)) ?? null,
        }),
      setBaseUrl: (baseUrl) =>
        saveSetup(() => actions.setBaseUrl(baseUrl), {
          ...value,
          address: address.kind === 'primary' ? { ...address, baseUrl } : address,
        }),
      setDefaultEndpoint: (defaultChatEndpoint, baseUrl) =>
        saveSetup(() => actions.setDefaultEndpoint(defaultChatEndpoint, baseUrl), {
          ...value,
          address:
            address.kind === 'custom'
              ? {
                  ...address,
                  defaultChatEndpoint,
                  endpointUrls: { ...address.endpointUrls, [defaultChatEndpoint]: baseUrl },
                }
              : address,
        }),
      setEndpointUrl: (endpoint, baseUrl) =>
        saveSetup(() => actions.setEndpointUrl(endpoint, baseUrl), {
          ...value,
          address:
            address.kind === 'custom'
              ? { ...address, endpointUrls: { ...address.endpointUrls, [endpoint]: baseUrl } }
              : address,
        }),
    },
  };

  const needsCustomAddress =
    address.kind === 'custom' && !address.endpointUrls[address.defaultChatEndpoint]?.trim();
  const needsPrimaryAddress =
    address.kind === 'primary' &&
    value.provider?.authType !== 'iam-gcp' &&
    (!address.baseUrl.trim() || Boolean(value.provider?.authOptional && isVirtualPreset));
  const showQuickKey = !isConfigured && apiKeys?.length === 0;
  const needsSortable = !showQuickKey && apiKeys !== null;
  const [scrollContentHeight, setScrollContentHeight] = useState<number | null>(null);
  const updateScrollContentHeight = useCallback((height: number) => {
    const next = Math.ceil(height);
    if (next <= 0) return;
    setScrollContentHeight((previous) =>
      previous !== null && Math.abs(previous - next) <= 1 ? previous : next,
    );
  }, []);

  const estimatedHeight = Math.min(
    MAX_DRAWER_SCROLL_HEIGHT,
    (account ? 112 : 0) +
      (vertexAuth ? 180 : 0) +
      124 +
      (apiKeys?.length ?? 0) * 68 +
      (value.apiKeyUrl ? 48 : 0),
  );
  const resolvedContentHeight = scrollContentHeight ?? estimatedHeight;
  const boundedScrollHeight = Math.min(resolvedContentHeight, MAX_DRAWER_SCROLL_HEIGHT);

  const handleContinue = async () => {
    await saveSetup(async () => Boolean(await onEnsurePresetImported()), value);
  };

  const sections = (
    <View
      className="gap-3"
      onLayout={
        needsSortable
          ? (event) => updateScrollContentHeight(event.nativeEvent.layout.height)
          : undefined
      }
    >
      {account ? (
        <ConfigAccountSection
          isConfigured={isConfigured}
          isVirtualPreset={isVirtualPreset}
          onEnsurePresetImported={onEnsurePresetImported}
          onSetupCommitted={commitSetup}
          onSetupPendingChange={onSetupPendingChange}
          value={value}
          account={account}
        />
      ) : null}
      {vertexAuth ? (
        <ProviderVertexAuthSection
          auth={{
            config: vertexAuth.config,
            save: (config) =>
              saveSetup(() => vertexAuth.save(config), {
                ...value,
                vertexAuth: { ...vertexAuth, config },
              }),
          }}
          disabled={value.isBusy}
        />
      ) : null}
      {!isConfigured && (needsCustomAddress || needsPrimaryAddress) ? (
        <ProviderAddressSection value={drawerValue} />
      ) : null}
      {value.provider?.authOptional && isVirtualPreset ? (
        <Button
          disabled={value.isBusy}
          loading={value.isBusy}
          onPress={() => void handleContinue()}
          testID="provider-detail-auth-optional-continue"
        >
          {t('settings.provider.config.continue')}
        </Button>
      ) : null}
      {showQuickKey ? (
        <Section title={t('settings.provider.apiService.keys.title')}>
          <Section.Item>
            <QuickApiKeyField disabled={value.isBusy} onAdd={drawerValue.actions.addApiKey} />
          </Section.Item>
          {value.apiKeyUrl ? (
            <Section.Item
              accessibilityRole="link"
              label={t('onboarding.connection.getKey')}
              onPress={() => void openExternalUrl(value.apiKeyUrl ?? '')}
              testID="provider-detail-get-api-key"
            />
          ) : null}
        </Section>
      ) : apiKeys !== null ? (
        <ProviderApiKeysSection apiKeys={apiKeys} value={drawerValue} />
      ) : null}
    </View>
  );

  return (
    <>
      {needsSortable ? (
        <View style={{ height: boundedScrollHeight }}>
          <Sortable.Root scrollController={scroll.controller}>
            {({ isDragging }) => (
              <ScrollInteractionBoundary>
                {(scrollHandlers) => (
                  <ScrollView
                    {...scrollHandlers}
                    keyboardDismissMode="on-drag"
                    keyboardShouldPersistTaps="handled"
                    nestedScrollEnabled
                    onContentSizeChange={(_width, height) => updateScrollContentHeight(height)}
                    onScroll={scroll.onScroll}
                    ref={scroll.setRef}
                    scrollEnabled={!isDragging && resolvedContentHeight > MAX_DRAWER_SCROLL_HEIGHT}
                    style={styles.drawerScroll}
                  >
                    {sections}
                  </ScrollView>
                )}
              </ScrollInteractionBoundary>
            )}
          </Sortable.Root>
        </View>
      ) : (
        sections
      )}
      {isConfigured && isOpen ? (
        <View className="items-center">
          <Button
            icon={<ChevronUpIcon />}
            onPress={onClose}
            size="xs"
            testID="provider-detail-collapse-config"
            variant="ghost"
          >
            {t('settings.provider.detail.collapse')}
          </Button>
        </View>
      ) : null}
    </>
  );
}

const SIGNED_OUT_ACCOUNT: ProviderAccountStatus = {
  balance: null,
  displayName: null,
  email: null,
  signedIn: false,
  updatedAt: null,
};

function ConfigAccountSection({
  account,
  isConfigured,
  isVirtualPreset,
  onEnsurePresetImported,
  onSetupCommitted,
  onSetupPendingChange,
  value,
}: {
  account: NonNullable<ProviderConfigurationValue['account']>;
  isConfigured: boolean;
  isVirtualPreset: boolean;
  onEnsurePresetImported: () => Promise<unknown>;
  onSetupCommitted: () => void;
  onSetupPendingChange: (pending: boolean) => void;
  value: ProviderConfigurationValue;
}) {
  const providers = useBackendModule('providers');
  const queryClient = useQueryClient();
  const refreshKeys = useCommittedCallback(account.onKeysChanged);
  const { providerId } = value;
  const [startedFromVirtualPreset] = useState(isVirtualPreset);
  const imported = useRef(false);
  const shouldReadAccount = useCommittedCallback(() => !isVirtualPreset || imported.current);
  const ensureImported = useCommittedCallback(async () => {
    if (!isVirtualPreset || imported.current) return;
    if (!(await onEnsurePresetImported())) throw new ProviderAccountError('cancelled');
    imported.current = true;
  });
  const accountBackend = useMemo(() => {
    if (!startedFromVirtualPreset) return null;
    const accounts = providers.accounts;
    const scopedAccounts: ProviderAccountsModule = {
      begin: async (id) => {
        await ensureImported();
        return accounts.begin(id);
      },
      signIn: async (id, interaction) => {
        await ensureImported();
        interaction.signal.throwIfAborted();
        return accounts.signIn(id, interaction);
      },
      getStatus: (id) =>
        shouldReadAccount() ? accounts.getStatus(id) : Promise.resolve(SIGNED_OUT_ACCOUNT),
      refresh: (id) =>
        shouldReadAccount() ? accounts.refresh(id) : Promise.resolve(SIGNED_OUT_ACCOUNT),
      cancel: (id) => accounts.cancel(id),
      getCapabilities: (provider) => accounts.getCapabilities(provider),
      logout: (id) => accounts.logout(id),
      receiveRedirect: (url) => accounts.receiveRedirect(url),
    };
    // Scope the preflight to the shared account section, whose only backend dependency is
    // providers.accounts. Keep the boundary mounted when the preset becomes a saved provider.
    return { providers: { ...providers, accounts: scopedAccounts } } as Backend;
  }, [ensureImported, providers, shouldReadAccount, startedFromVirtualPreset]);

  const section = (
    <ProviderAccountSection
      account={{
        ...account,
        onBusyChange: (busy) => {
          account.onBusyChange(busy);
          if (!isConfigured) onSetupPendingChange(busy);
        },
        onKeysChanged: async () => {
          await refreshKeys();
          const status = queryClient.getQueryData<ProviderAccountStatus>(
            queryKeys.providers.account(providerId),
          );
          if (
            !isConfigured &&
            status?.signedIn &&
            isProviderConfigurationReady({ ...value, account: { ...account, signedIn: true } })
          ) {
            onSetupCommitted();
          }
        },
      }}
      providerId={providerId}
      providerName={value.name}
    />
  );
  return accountBackend ? (
    <BackendProvider backend={accountBackend}>{section}</BackendProvider>
  ) : (
    section
  );
}

function QuickApiKeyField({
  disabled,
  onAdd,
}: {
  disabled: boolean;
  onAdd: (entry: ApiKeyEntry) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState('');
  const [clipboardCandidate, setClipboardCandidate] = useState<string | null>(null);
  const addingRef = useRef(false);

  const trimmedKey = key.trim();
  const candidateEntry = { id: 'first-key', isEnabled: true, key: trimmedKey };
  const error = trimmedKey ? getApiKeyValidationError(candidateEntry, [candidateEntry]) : undefined;

  const submitKey = useCallback(
    (rawKey: string) => {
      const normalized = rawKey.trim();
      if (!normalized || addingRef.current) return;
      const entryCandidate = { id: 'first-key', isEnabled: true, key: normalized };
      if (getApiKeyValidationError(entryCandidate, [entryCandidate])) return;
      addingRef.current = true;
      void onAdd({ ...createApiKeyEntry(), key: normalized })
        .then((added) => {
          if (added) {
            setKey('');
            setClipboardCandidate(null);
          }
        })
        .finally(() => {
          addingRef.current = false;
        });
    },
    [onAdd],
  );

  const handleFocus = useCallback(() => {
    if (trimmedKey) return;
    void Clipboard.getStringAsync()
      .then((text) => {
        setClipboardCandidate(detectClipboardApiKeyCandidate(text));
      })
      .catch(() => undefined);
  }, [trimmedKey]);

  const handlePasteCandidate = useCallback(() => {
    if (!clipboardCandidate) return;
    setKey(clipboardCandidate);
    setClipboardCandidate(null);
    submitKey(clipboardCandidate);
  }, [clipboardCandidate, submitKey]);

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <Input
            accessibilityLabel={t('settings.provider.apiService.apiKey')}
            disabled={disabled}
            invalid={Boolean(error)}
            onChangeText={(next) => {
              setKey(next);
              if (next.trim()) setClipboardCandidate(null);
            }}
            onFocus={handleFocus}
            onSubmitEditing={() => submitKey(key)}
            placeholder={t('settings.provider.apiService.apiKeysPlaceholder')}
            returnKeyType="done"
            testID="provider-detail-first-api-key-input"
            type="password"
            value={key}
            visibilityAccessibilityLabels={{
              hide: t('settings.provider.apiService.hideApiKeys'),
              show: t('settings.provider.apiService.showApiKeys'),
            }}
          />
        </View>
        <Button
          disabled={disabled || !trimmedKey || Boolean(error)}
          onPress={() => submitKey(key)}
          size="sm"
          testID="provider-detail-first-api-key-add"
        >
          {t('common.add')}
        </Button>
      </View>
      {clipboardCandidate && !trimmedKey ? (
        <View className="flex-row items-center">
          <Button
            disabled={disabled}
            onPress={handlePasteCandidate}
            size="xs"
            testID="provider-detail-paste-api-key"
            variant="tonal"
          >
            {t('settings.provider.detail.pasteFromClipboard')}
          </Button>
        </View>
      ) : null}
      {error ? (
        <Text className="text-sm text-destructive">{t(API_KEY_ERROR_LABELS[error])}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  drawerScroll: {
    flex: 1,
  },
});
