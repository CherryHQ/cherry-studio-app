import PlayIcon from '@cherrystudio/app-icons/icons/play';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import { SheetContent } from '@ui/components/bottom-sheet/sheet-content';
import { Button } from '@ui/components/button';
import { Section } from '@ui/components/section';
import { SectionCardSurface } from '@ui/components/section/section-surface';
import { ContentStack } from '@ui/layout/content-stack';
import { cn } from '@ui/utils/cn';
import { pressSurface } from '@ui/utils/press-surface';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { View } from 'react-native';

type AudioOption = {
  id: string;
  label: string;
  accessibilityLabel: string;
  description?: string;
  previewLabel: string;
  previewTestID?: string;
  isPreviewing: boolean;
  selected: boolean;
  previewDisabled: boolean;
  onPreview: () => void;
  onSelect: () => void;
};

/** Preview playback is independent of the selected value. */
export function AudioOptions({ options }: { options: readonly AudioOption[] }) {
  const backgroundColor = useThemeColor('background');
  return (
    <SheetContent layout="options">
      <Section contentClassName="gap-1" variant="plain">
        {options.map(
          ({
            id,
            label,
            accessibilityLabel,
            description,
            previewLabel,
            previewTestID,
            isPreviewing,
            selected,
            previewDisabled,
            onSelect,
            onPreview,
          }) => {
            return (
              <View
                className={cn(
                  'flex-row items-center gap-3 px-3 py-1',
                  pressSurface.card.outerRadiusClassName,
                  isPreviewing && 'bg-secondary/60',
                )}
                collapsable={false}
                key={id}
              >
                <Button
                  accessibilityLabel={previewLabel}
                  accessibilityState={{ selected: isPreviewing }}
                  disabled={previewDisabled}
                  haptic="light"
                  hitSlop={6}
                  icon={
                    <View className="size-4 items-center justify-center">
                      {isPreviewing ? (
                        <SquareIcon className="text-background" fill={backgroundColor} size={11} />
                      ) : (
                        <PlayIcon className="translate-x-[0.5px] text-foreground" size={14} />
                      )}
                    </View>
                  }
                  onPress={onPreview}
                  shape="pill"
                  size="sm"
                  testID={previewTestID}
                  variant={isPreviewing ? 'default' : 'secondary'}
                />
                <ContentStack size="remaining">
                  <SectionCardSurface>
                    <Section.RadioItem
                      accessibilityLabel={accessibilityLabel}
                      description={description}
                      inset="none"
                      label={label}
                      onPress={onSelect}
                      selected={selected}
                    />
                  </SectionCardSurface>
                </ContentStack>
              </View>
            );
          },
        )}
      </Section>
    </SheetContent>
  );
}
