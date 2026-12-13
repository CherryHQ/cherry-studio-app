import {
  ScrollInteractionBoundary,
  Sortable,
  Spinner,
  useSortableScrollController,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PolicyEditable, PolicyGroup } from '@/frontend/components/Policy';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
import { keyboardBottomOffset } from '@/frontend/utils/constants';

import { ProviderAccountSection } from './components/ProviderAccountSection';
import { ProviderAddressSection } from './components/ProviderAddressSection';
import { ProviderApiKeysSection } from './components/ProviderApiKeysSection';
import { ProviderConnectionTestSection } from './components/ProviderConnectionTestSection';
import { ProviderIdentitySection } from './components/ProviderIdentitySection';
import { ProviderVertexAuthSection } from './components/ProviderVertexAuthSection';
import { isVertexAuthConfigured } from './utils/providerVertexAuth';

/**
 * The one provider configuration screen body, shared by provider details, setup from the
 * catalog, custom provider creation and onboarding. Sections always appear in the same
 * order and hide themselves when they do not apply; callers only add a header, a footer
 * inside the scroll view, or a fixed bottom action.
 *
 * The scroll view mounts before `value` lands, so the native header keeps its inset.
 */
export function ProviderConfiguration({
  bottomAction,
  footer,
  header,
  testID,
  value,
}: {
  bottomAction?: ReactNode;
  footer?: ReactNode;
  header?: ReactNode;
  testID?: string;
  value: ProviderConfigurationValue | undefined;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const scroll = useSortableScrollController<KeyboardAwareScrollViewRef>();
  const contentContainerStyle = useMemo(
    () => (bottomAction ? styles.content : [styles.content, { paddingBottom: insets.bottom }]),
    [bottomAction, insets.bottom],
  );

  return (
    <ContentStack size="fill" testID={testID}>
      <Sortable.Root scrollController={scroll.controller}>
        {({ isDragging }) => (
          <ScrollInteractionBoundary>
            {(scrollHandlers) => (
              <KeyboardAwareScrollView
                {...scrollHandlers}
                alwaysBounceVertical={false}
                bottomOffset={keyboardBottomOffset}
                contentContainerStyle={contentContainerStyle}
                contentInsetAdjustmentBehavior="automatic"
                disableScrollOnKeyboardHide
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                mode="layout"
                onScroll={scroll.onScroll}
                ref={scroll.setRef}
                scrollEnabled={!isDragging}
                showsVerticalScrollIndicator={false}
                style={styles.screen}
              >
                {header}
                {value ? (
                  <View className="gap-6 px-4 pt-3 pb-8">
                    <ProviderSections footer={footer} value={value} />
                  </View>
                ) : (
                  <View className="items-center py-10">
                    <Spinner accessibilityLabel={t('settings.provider.loading')} />
                  </View>
                )}
              </KeyboardAwareScrollView>
            )}
          </ScrollInteractionBoundary>
        )}
      </Sortable.Root>
      {bottomAction}
    </ContentStack>
  );
}

/**
 * The sections in their fixed order. An organization's provider gathers what it owns, the keys and
 * addresses, into one locked group; checking the connection stays outside because it changes
 * nothing.
 */
function ProviderSections({
  footer,
  value,
}: {
  footer?: ReactNode;
  value: ProviderConfigurationValue;
}) {
  const identity = <ProviderIdentitySection value={value} />;
  const apiKeys = value.apiKeys ? (
    <ProviderApiKeysSection apiKeys={value.apiKeys} value={value} />
  ) : null;
  const vertexAuth = value.vertexAuth ? (
    <ProviderVertexAuthSection auth={value.vertexAuth} disabled={value.isBusy} />
  ) : null;
  const address = <ProviderAddressSection value={value} />;
  const connectionTest =
    value.models && (value.apiKeys || value.account?.signedIn || value.vertexAuth) ? (
      <ProviderConnectionTestSection
        key={`${value.providerId}:${value.connectionKey ?? ''}`}
        credentials={
          value.vertexAuth
            ? { kind: 'service-account', ready: isVertexAuthConfigured(value.vertexAuth.config) }
            : value.account?.signedIn
              ? { kind: 'account' }
              : {
                  kind: 'api-key',
                  keys: value.apiKeys ?? [],
                  optional: value.provider?.authOptional ?? false,
                }
        }
        disabled={value.isBusy}
        models={value.models}
        providerId={value.providerId}
      />
    ) : null;

  return (
    <PolicyEditable
      fallback={
        <>
          {identity}
          <PolicyGroup>
            {apiKeys}
            {vertexAuth}
            {address}
          </PolicyGroup>
          {connectionTest}
          {footer}
        </>
      }
      field="provider"
    >
      {identity}
      {value.account ? (
        <ProviderAccountSection
          account={value.account}
          providerId={value.providerId}
          providerName={value.name}
        />
      ) : null}
      {apiKeys}
      {vertexAuth}
      {connectionTest}
      {address}
      {footer}
    </PolicyEditable>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  screen: {
    flex: 1,
  },
});
