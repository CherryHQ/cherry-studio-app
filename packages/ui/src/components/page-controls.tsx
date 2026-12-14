import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';

import { Inline } from '../layout/content-stack';
import { Button } from './button';
import { Typography } from './typography';
import { Glyph } from './typography/glyph';

export type PageControlsProps = {
  pageLabel: string;
  countLabel: string;
  previousLabel: string;
  nextLabel: string;
  onPrevious?: () => void;
  onNext?: () => void;
  testID?: string;
};
export function PageControls({
  pageLabel,
  countLabel,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  testID,
}: PageControlsProps) {
  return (
    <Inline testID={testID ? `${testID}-navigation` : undefined}>
      <Button
        accessibilityLabel={previousLabel}
        disabled={!onPrevious}
        icon={<Glyph icon={ChevronLeftIcon} tone="muted" />}
        onPress={onPrevious}
        size="xs"
        testID={testID ? `${testID}-previous` : undefined}
        variant="ghost"
      />
      <Typography.Caption
        accessibilityLabel={pageLabel}
        accessibilityLiveRegion="polite"
        format="numeric"
      >
        {countLabel}
      </Typography.Caption>
      <Button
        accessibilityLabel={nextLabel}
        disabled={!onNext}
        icon={<Glyph icon={ChevronRightIcon} tone="muted" />}
        onPress={onNext}
        size="xs"
        testID={testID ? `${testID}-next` : undefined}
        variant="ghost"
      />
    </Inline>
  );
}
