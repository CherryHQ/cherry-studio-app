import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Image } from '@ui/components/image';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { type ReactElement, useState } from 'react';
import { StyleSheet, View } from 'react-native';

export type CitationProps = {
  accessibilityLabel: string;
  icon: ReactElement;
  siteName: string;
  publishedDate?: string;
  title?: string;
  content?: string;
  onPress: () => void;
};

function SourceCard({
  accessibilityLabel,
  icon,
  siteName,
  publishedDate,
  title,
  content,
  onPress,
}: CitationProps) {
  return (
    <BackgroundPressExclusion>
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="link"
        className="rounded-2xl border-continuous bg-background-subtle active:bg-secondary-active"
        contentClassName="gap-2.5 px-3 py-4"
        onPress={onPress}
      >
        <Inline gap="snug">
          {icon}
          <Typography.Caption emphasis="medium" fit="remaining" numberOfLines={1}>
            {siteName}
          </Typography.Caption>
          {publishedDate ? (
            <Typography.Caption fit="fixed">{publishedDate}</Typography.Caption>
          ) : null}
        </Inline>
        <ContentStack gap="tight">
          {title ? (
            <Typography.Compact emphasis="medium" numberOfLines={2}>
              {title}
            </Typography.Compact>
          ) : null}
          {content ? <Typography.Caption numberOfLines={3}>{content}</Typography.Caption> : null}
        </ContentStack>
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}
type FaviconStatus = 'failed' | 'loaded' | 'loading';

function SiteIcon({ siteName, faviconUrls }: { siteName: string; faviconUrls: readonly string[] }) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const [status, setStatus] = useState<FaviconStatus>(
    faviconUrls.length > 0 ? 'loading' : 'failed',
  );
  const faviconUrl = faviconUrls[sourceIndex];
  const fallbackInitial = siteName.charAt(0).toUpperCase() || '?';

  const handleError = () => {
    if (sourceIndex < faviconUrls.length - 1) {
      setSourceIndex(sourceIndex + 1);
      setStatus('loading');
      return;
    }

    setStatus('failed');
  };

  return (
    <View
      accessibilityElementsHidden
      // Favicons are site artwork drawn for light pages; a dark mark on the dark theme fill vanishes.
      className={`relative size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border border-continuous ${
        status === 'loaded' ? 'bg-constant-white' : 'bg-secondary'
      }`}
      importantForAccessibility="no-hide-descendants"
    >
      {status !== 'loaded' ? (
        <Typography.Caption emphasis="strong" tone="subtle">
          {fallbackInitial}
        </Typography.Caption>
      ) : null}
      {faviconUrl && status !== 'failed' ? (
        <Image
          accessible={false}
          cachePolicy="memory-disk"
          contentFit="contain"
          onDisplay={() => setStatus('loaded')}
          onError={handleError}
          recyclingKey={faviconUrl}
          source={{ uri: faviconUrl }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}

function CitationSummary({
  icons,
  label,
  onPress,
}: {
  /** Key icons by source so each fallback chain follows its own site. */
  icons: readonly ReactElement[];
  label: string;
  onPress: () => void;
}) {
  return (
    <BackgroundPressExclusion className="-mx-2 self-start">
      <TactilePressable
        accessibilityLabel={label}
        accessibilityRole="button"
        className="rounded-lg active:bg-secondary-active"
        contentClassName="min-h-11 flex-row items-center gap-2 px-2"
        onPress={onPress}
      >
        <Inline>
          {icons.slice(0, 3).map((icon, index) => (
            <View key={icon.key} style={{ marginLeft: index === 0 ? 0 : -4, zIndex: 3 - index }}>
              {icon}
            </View>
          ))}
        </Inline>
        <Typography.Compact emphasis="medium" tone="subtle">
          {label}
        </Typography.Compact>
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}

export const Citation = Object.assign(SourceCard, { Icon: SiteIcon, Summary: CitationSummary });
