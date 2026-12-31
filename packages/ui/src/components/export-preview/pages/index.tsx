import { CardStack, type CardStackProps } from '@ui/components/card-stack';
import { Image } from '@ui/components/image';
import { ImageFailure } from '@ui/components/image-viewport/attachment-image';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { type ComponentProps, type ReactNode, useCallback, useState } from 'react';
import { View } from 'react-native';

export function Pages<T>({ bottomInset, ...props }: CardStackProps<T> & { bottomInset: number }) {
  return (
    <View
      className="min-h-0 flex-1"
      style={{ paddingBottom: props.items.length > 1 ? bottomInset : 0 }}
    >
      <CardStack {...props} />
    </View>
  );
}

function PreviewImage({
  label,
  failureLabel,
  onError,
  ...props
}: ComponentProps<typeof Image> & { label: string; failureLabel: string }) {
  const [hasError, setHasError] = useState(false);
  if (hasError) return <ImageFailure label={label} failureLabel={failureLabel} />;
  return (
    <Image
      {...props}
      onError={(event) => {
        setHasError(true);
        onError?.(event);
      }}
    />
  );
}

type FilePage = { uri: string; name: string };
type FilePagesProps<T extends FilePage> = Pick<
  CardStackProps<T>,
  'items' | 'index' | 'onIndexChange' | 'labels'
> & {
  original: boolean;
  failureLabel: string;
  bottomInset: number;
  fallback?: ReactNode;
  renderFileIcon(item: T, metrics: { size: number; iconSize: number }): ReactNode;
};

export function FilePages<T extends FilePage>({
  items,
  original,
  failureLabel,
  renderFileIcon,
  bottomInset,
  fallback,
  ...props
}: FilePagesProps<T>) {
  const [aspectRatios, setAspectRatios] = useState<Record<string, number>>({});
  const [failedUris, setFailedUris] = useState<Record<string, true>>({});
  const recordAspectRatio = useCallback((uri: string, width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    const ratio = width / height;
    setAspectRatios((current) => (current[uri] === ratio ? current : { ...current, [uri]: ratio }));
  }, []);
  const recordFailure = useCallback((uri: string) => {
    setFailedUris((current) => (current[uri] ? current : { ...current, [uri]: true }));
  }, []);
  function renderItem(item: T, frame: { width: number; height: number }) {
    const previewSize = Math.max(48, Math.min(112, frame.width - 32));
    const icon = original
      ? renderFileIcon(item, { size: previewSize, iconSize: (previewSize / 112) * 60 })
      : null;
    if (icon) {
      return (
        <View
          className="flex-1 items-center justify-center gap-5 overflow-hidden rounded-3xl bg-card px-4 dark:border dark:border-border dark:bg-background"
          pointerEvents="none"
        >
          {icon}
          <Typography.Body align="center" emphasis="medium" numberOfLines={2}>
            {item.name}
          </Typography.Body>
        </View>
      );
    }
    if (!original) {
      return (
        <PreviewImage
          key={item.uri}
          label={item.name}
          failureLabel={failureLabel}
          source={{ uri: item.uri }}
          contentFit="contain"
          className="h-full w-full bg-card"
          recyclingKey={item.uri}
        />
      );
    }
    const isSingle = items.length === 1;
    const horizontalMargin = isSingle ? 16 : 0;
    const availWidth = Math.max(1, frame.width - horizontalMargin * 2);
    const availHeight = Math.max(1, frame.height - (isSingle ? bottomInset : 0));
    const ratio = aspectRatios[item.uri];
    const hasFailed = Boolean(failedUris[item.uri]);
    const fittedWidth = ratio ? Math.min(availWidth, availHeight * ratio) : availWidth;
    const fittedHeight = ratio ? fittedWidth / ratio : Math.min(availWidth, availHeight);
    return (
      <ContentStack align="center" justify="center" size="fill">
        <View
          className={
            hasFailed
              ? 'overflow-hidden rounded-3xl bg-card dark:border dark:border-border dark:bg-background'
              : 'overflow-hidden rounded-3xl border border-border-subtle'
          }
          style={{ height: fittedHeight, width: fittedWidth }}
        >
          <PreviewImage
            key={item.uri}
            label={item.name}
            failureLabel={failureLabel}
            source={{ uri: item.uri }}
            contentFit={ratio ? 'cover' : 'contain'}
            className="h-full w-full"
            onError={() => recordFailure(item.uri)}
            onLoad={({ source }) => recordAspectRatio(item.uri, source.width, source.height)}
            recyclingKey={item.uri}
          />
        </View>
      </ContentStack>
    );
  }

  if (fallback) return fallback;
  return (
    <Pages
      {...props}
      items={items}
      bottomInset={bottomInset}
      surface={original ? 'none' : 'card'}
      renderItem={(item, frame) => (
        <View className="flex-1" style={{ paddingBottom: items.length === 1 ? bottomInset : 0 }}>
          {renderItem(item, frame)}
        </View>
      )}
    />
  );
}
