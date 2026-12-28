import XIcon from '@cherrystudio/app-icons/icons/x';
import { LegendList, type LegendListProps, type LegendListRef } from '@legendapp/list/react-native';
import { type ReactNode, useState } from 'react';
import { type AccessibilityState, Pressable, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { StateRegion } from '../../layout/state-region';
import { cn } from '../../utils/cn';
import { pressSurface } from '../../utils/press-surface';
import { useResetScrollOnChange } from '../../utils/use-reset-scroll-on-change';
import { Button } from '../button';
import { ContentState } from '../content-state';
import { Spinner } from '../loading/spinner';
import { SearchField } from '../search-field';
import { Surface } from '../surface';
import { Typography } from '../typography';

type PanelProps = {
  children: ReactNode;
  filters?: ReactNode;
  placeholder: string;
  clearLabel: string;
  closeLabel: string;
  value: string;
  onChangeText: (value: string) => void;
  onClear: () => void;
  onClose: () => void;
  inputTestID?: string;
  closeTestID?: string;
};

function Panel({
  children,
  filters,
  placeholder,
  clearLabel,
  closeLabel,
  value,
  onChangeText,
  onClear,
  onClose,
  inputTestID,
  closeTestID,
}: PanelProps) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior="padding"
      // The dock already includes this inset; keep its 12px gap when the keyboard replaces it.
      keyboardVerticalOffset={-insets.bottom}
      style={styles.fill}
    >
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
        {filters ? <View className="px-5 pt-4 pb-3">{filters}</View> : null}
        {children}
        <View
          className="flex-row items-center gap-3 px-4 pt-3"
          style={{ paddingBottom: insets.bottom + 12 }}
        >
          <SearchField
            accessibilityLabel={placeholder}
            autoFocus
            clearAccessibilityLabel={clearLabel}
            onChangeText={onChangeText}
            onClear={onClear}
            placeholder={placeholder}
            style={styles.fill}
            testID={inputTestID}
            value={value}
            variant="surface"
          />
          <Surface interactive shape="circle">
            <Button
              accessibilityLabel={closeLabel}
              icon={<XIcon />}
              onPress={onClose}
              shape="pill"
              size="lg"
              testID={closeTestID}
              variant="ghost"
            />
          </Surface>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

type ResultsProps<T> = Pick<
  LegendListProps<T>,
  'extraData' | 'getItemType' | 'keyExtractor' | 'onEndReached'
> & {
  data: readonly T[];
  renderItem: NonNullable<LegendListProps<T>['renderItem']>;
  identity: string | number;
  refreshing: boolean;
  loadingMore: boolean;
  loadingLabel: string;
  empty?: { description: string; icon?: ReactNode };
};

function Results<T>(props: ResultsProps<T>) {
  const { data, loadingLabel, refreshing } = props;
  const [layout, setLayout] = useState<'initial' | 'empty' | 'ready'>('initial');
  const hasRows = data.length > 0;
  const awaitingData = refreshing && !hasRows;
  // Returning from empty starts a new placement cycle even if the list stays mounted.
  if (!refreshing && !hasRows && layout !== 'empty') setLayout('empty');
  const showLoading = awaitingData || (hasRows && layout !== 'ready');
  const busy = refreshing || showLoading;
  return (
    <ContentStack accessibilityState={{ busy }} size="fill" pointerEvents={busy ? 'none' : 'auto'}>
      {layout !== 'initial' || !awaitingData ? (
        <ResultList
          {...props}
          busy={busy}
          onReady={() => {
            if (hasRows) setLayout('ready');
          }}
        />
      ) : null}
      {showLoading ? (
        <StateRegion placement="cover" spacing="row">
          <ContentState.Loading title={loadingLabel} />
        </StateRegion>
      ) : refreshing ? (
        <Spinner
          accessible
          accessibilityLabel={loadingLabel}
          accessibilityLiveRegion="polite"
          accessibilityRole="progressbar"
          accessibilityState={{ busy: true }}
          className="absolute right-5 bottom-4"
          size="sm"
        />
      ) : null}
    </ContentStack>
  );
}

function ResultList<T>({
  busy,
  onReady,
  identity,
  refreshing,
  loadingLabel,
  empty,
  loadingMore,
  ...props
}: ResultsProps<T> & { busy: boolean; onReady: () => void }) {
  const listRef = useResetScrollOnChange<LegendListRef>(identity);
  return (
    <LegendList
      accessibilityElementsHidden={busy}
      contentContainerStyle={styles.listContent}
      {...props}
      estimatedItemSize={72}
      importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}
      ref={listRef}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={
        empty ? (
          <View className={cn('px-6', empty.icon ? 'py-6' : 'py-12')}>
            <ContentState.Empty description={empty.description} icon={empty.icon} />
          </View>
        ) : null
      }
      ListFooterComponent={
        loadingMore ? (
          <View className="items-center py-4">
            <Spinner accessibilityLabel={loadingLabel} />
          </View>
        ) : null
      }
      maintainVisibleContentPosition
      onEndReachedThreshold={0.7}
      onReady={onReady}
      recycleItems
      showsVerticalScrollIndicator={false}
      style={[styles.fill, refreshing && styles.dimmedList]}
    />
  );
}

function Header({ children }: { children: string }) {
  return (
    <View className="px-5 pt-4 pb-2">
      <Typography.Body accessibilityRole="header" emphasis="medium">
        {children}
      </Typography.Body>
    </View>
  );
}

type ResultProps = {
  children: ReactNode;
  accessibilityLabel: string;
  accessibilityState?: AccessibilityState;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
};
function Result({
  children,
  accessibilityLabel,
  accessibilityState,
  selected,
  disabled,
  onPress,
}: ResultProps) {
  const isItemDisabled = Boolean(disabled || accessibilityState?.disabled);
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{
        ...accessibilityState,
        disabled: isItemDisabled,
        selected,
      }}
      className={cn(
        'min-h-12 justify-center',
        pressSurface.list.itemInsetClassName,
        isItemDisabled && 'opacity-40',
      )}
      disabled={isItemDisabled}
      onPress={onPress}
    >
      {({ pressed }) => (
        <View
          className={cn(
            'px-3',
            pressSurface.list.itemRadiusClassName,
            selected && 'bg-secondary/70',
            pressed && 'bg-foreground/5',
          )}
          collapsable={false}
        >
          {children}
        </View>
      )}
    </Pressable>
  );
}

function More({
  disabled,
  loading,
  onPress,
  children,
}: {
  disabled: boolean;
  loading: boolean;
  onPress: () => void;
  children: string;
}) {
  return (
    <View className="items-start px-5 py-3">
      <Button disabled={disabled} loading={loading} onPress={onPress} variant="ghost">
        {children}
      </Button>
    </View>
  );
}

export const SearchPanel = Object.assign(Panel, { Header, Result, Results, More });

const styles = StyleSheet.create({
  fill: { flex: 1 },
  dimmedList: { opacity: 0.6 },
  listContent: { flexGrow: 1, paddingBottom: layoutSpacing.itemGap },
});
