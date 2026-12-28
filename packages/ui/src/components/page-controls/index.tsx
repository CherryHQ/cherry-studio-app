import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { Button } from '../button';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export type PageControlsProps = {
  placement?: 'inline' | 'footer';
  pageLabel: string;
  countLabel: string;
  previousLabel: string;
  nextLabel: string;
  onPrevious?: () => void;
  onNext?: () => void;
  testID?: string;
  previousTestID?: string;
  nextTestID?: string;
};
export function PageControls({
  placement = 'inline',
  pageLabel,
  countLabel,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  testID,
  previousTestID,
  nextTestID,
}: PageControlsProps) {
  const inFooter = placement === 'footer';
  const navigationID = testID ? `${testID}-navigation` : undefined;
  const Position = inFooter ? Typography.Compact : Typography.Caption;
  const controls = (
    <>
      <Button
        accessibilityLabel={previousLabel}
        disabled={!onPrevious}
        icon={inFooter ? <ChevronLeftIcon /> : <Glyph icon={ChevronLeftIcon} tone="muted" />}
        onPress={onPrevious}
        size={inFooter ? 'sm' : 'xs'}
        testID={previousTestID ?? (testID ? `${testID}-previous` : undefined)}
        variant="ghost"
      />
      <Position
        emphasis={inFooter ? 'medium' : undefined}
        accessibilityLabel={pageLabel}
        accessibilityLiveRegion="polite"
        format="numeric"
      >
        {countLabel}
      </Position>
      <Button
        accessibilityLabel={nextLabel}
        disabled={!onNext}
        icon={inFooter ? <ChevronRightIcon /> : <Glyph icon={ChevronRightIcon} tone="muted" />}
        onPress={onNext}
        size={inFooter ? 'sm' : 'xs'}
        testID={nextTestID ?? (testID ? `${testID}-next` : undefined)}
        variant="ghost"
      />
    </>
  );
  return inFooter ? (
    <View
      testID={navigationID}
      className="min-h-11 flex-row items-center rounded-xl border-continuous bg-secondary"
    >
      {controls}
    </View>
  ) : (
    <Inline testID={navigationID}>{controls}</Inline>
  );
}
