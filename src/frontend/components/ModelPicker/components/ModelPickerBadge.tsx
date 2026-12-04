import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import type { ModelPickerCapabilityFilter } from '../utils/modelPickerBadges';

const badgeChipBackgrounds: Record<Exclude<ModelPickerCapabilityFilter, 'free'>, string> = {
  vision: 'bg-tag-blue',
  reasoning: 'bg-tag-amber',
  functionCalling: 'bg-secondary',
  webSearch: 'bg-tag-blue',
};

/** A compact, inert visual mark; the containing row owns its spoken label. */
export function ModelPickerBadge({
  badge,
  testIDPrefix = 'model-picker-badge',
  variant = 'chip',
}: {
  badge: ModelPickerCapabilityFilter;
  testIDPrefix?: string;
  variant?: 'chip' | 'icon';
}) {
  const { t } = useTranslation();

  return (
    <View
      accessibilityElementsHidden
      className={
        badge === 'free'
          ? 'justify-center rounded-sm bg-tag-green px-1.25'
          : variant === 'icon'
            ? 'size-4 items-center justify-center'
            : `h-5 flex-row items-center justify-center rounded-lg px-1.5 ${badgeChipBackgrounds[badge]}`
      }
      importantForAccessibility="no-hide-descendants"
      style={styles.badge}
      testID={`${testIDPrefix}-${badge}`}
    >
      {badge === 'free' ? (
        <Text className="font-medium text-xs text-tag-green-foreground" numberOfLines={1}>
          {t('models.badge.free')}
        </Text>
      ) : badge === 'vision' ? (
        <EyeIcon className="size-3 text-tag-blue-foreground" />
      ) : badge === 'reasoning' ? (
        <BrainIcon className="size-3 text-tag-amber-foreground" />
      ) : badge === 'functionCalling' ? (
        <WrenchIcon className="size-3 text-muted-foreground" />
      ) : (
        <GlobeIcon className="size-3 text-tag-blue-foreground" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderCurve: 'continuous',
  },
});
