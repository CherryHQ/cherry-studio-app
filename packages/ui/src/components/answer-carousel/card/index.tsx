import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { Inline } from '@ui/layout/content-stack';
import { EdgeGuard } from '@ui/materials/edge-guard';
import {
  type ReactNode,
  createContext,
  use,
  useMemo,
  useState,
  useRef,
  useLayoutEffect,
  useCallback,
} from 'react';
import { Pressable, View, type ViewInstance } from 'react-native';

import { AnswerStatus, type AnswerState } from '../indicator';

type AnswerCardBinding = Readonly<{
  bodyHeight: number;
  index: number;
  isShown: boolean;
  siblingId: string;
  onCardRef: (id: string, card: ViewInstance | null) => void;
  onPressCard: (id: string, index: number) => void;
  width: number;
}>;

const CardContext = createContext<AnswerCardBinding | null>(null);
export function AnswerCardSlot({
  children,
  bodyHeight,
  index,
  isShown,
  onCardRef,
  onPressCard,
  siblingId,
  width,
}: AnswerCardBinding & { children: ReactNode }) {
  const value = useMemo(
    () => ({ bodyHeight, index, isShown, onCardRef, onPressCard, siblingId, width }),
    [bodyHeight, index, isShown, onCardRef, onPressCard, siblingId, width],
  );
  return <CardContext value={value}>{children}</CardContext>;
}
export function AnswerCard({
  name,
  status,
  testID,
  children,
  avatar,
  accessibilityHint,
  truncated,
  lengthLabel,
  pendingLabel,
}: {
  name: string;
  status?: AnswerState;
  testID?: string;
  children: ReactNode;
  avatar?: ReactNode;
  accessibilityHint: string;
  truncated: boolean;
  lengthLabel: () => string;
  pendingLabel: string;
}) {
  const binding = use(CardContext);
  if (!binding) throw new Error('AnswerCarousel.Card must be rendered by AnswerCarousel.');
  const { bodyHeight, index, isShown, onCardRef, onPressCard, siblingId, width } = binding;
  const [contentHeight, setContentHeight] = useState(0);
  const measuredHeight = useRef(0);
  useLayoutEffect(() => {
    setContentHeight(measuredHeight.current);
  }, [bodyHeight]);
  const ref = useCallback(
    (card: ViewInstance | null) => onCardRef(siblingId, card),
    [onCardRef, siblingId],
  );
  const isFolded = truncated || contentHeight > bodyHeight;

  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={name}
      accessibilityRole="button"
      accessibilityState={{ selected: isShown }}
      className="gap-2 rounded-2xl border-continuous border border-border-subtle bg-card px-3.5 pt-3 pb-3.5 active:opacity-80"
      onPress={() => onPressCard(siblingId, index)}
      ref={ref}
      style={{ width }}
      testID={testID}
    >
      <Inline gap="snug">
        {avatar}
        <Typography.Compact emphasis="strong" fit="remaining" numberOfLines={1}>
          {name}
        </Typography.Compact>
        {status ? (
          <AnswerStatus status={status} pendingLabel={pendingLabel} />
        ) : isFolded ? (
          <Inline>
            <Typography.Caption tone="subtle">{lengthLabel()}</Typography.Caption>
            <Glyph icon={ChevronRightIcon} size="caption" tone="subtle" />
          </Inline>
        ) : null}
      </Inline>
      {/* Keep streaming content out of a native mask, which can expose its black bitmap on mount. */}
      <View
        className="overflow-hidden"
        // Preview gestures belong to the cards; links, tables and code are interactive in full view.
        pointerEvents="none"
        style={{ height: contentHeight ? Math.min(contentHeight, bodyHeight) : bodyHeight }}
      >
        {/* Text measures no taller than its parent, so the body lays out free of the fold and
            the fold takes its height up to the cap. */}
        <View
          className="absolute top-0 right-0 left-0"
          onLayout={(event) => {
            const nextHeight = event.nativeEvent.layout.height;
            measuredHeight.current = nextHeight;
            setContentHeight((previous) =>
              previous > bodyHeight && nextHeight > bodyHeight ? previous : nextHeight,
            );
          }}
        >
          {children}
        </View>
        {isFolded ? <EdgeGuard.FoldedCard bodyHeight={bodyHeight} /> : null}
      </View>
    </Pressable>
  );
}
