import { ContentState, ZoomableImage } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { type ComponentProps, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ArtifactPreviewTarget } from '../ArtifactPreviewTransition/ArtifactPreviewTransition';

export function ArtifactImageViewer({
  accessibilityLabel,
  bottomBalanceInset,
  onLoad,
  onZoomChange,
  uri,
}: {
  accessibilityLabel: string;
  bottomBalanceInset?: number;
  onLoad?: ComponentProps<typeof ZoomableImage>['onLoad'];
  onZoomChange?: (isZoomed: boolean) => void;
  uri: string;
}) {
  const { t } = useTranslation();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const [{ height, width }, setSize] = useState({ height: 0, width: 0 });

  return (
    <ArtifactPreviewTarget>
      <ContentStack
        size="fill"
        onLayout={({ nativeEvent: { layout } }) =>
          setSize((current) =>
            current.width === layout.width && current.height === layout.height
              ? current
              : { height: layout.height, width: layout.width },
          )
        }
      >
        {failedUri === uri ? (
          <StateRegion placement="center" spacing="panel">
            <StateRegion placement="card" spacing="panel">
              <ContentState.Error
                description={t('fileViewer.readFailedDescription')}
                primaryAction={{ children: t('common.retry'), onPress: () => setFailedUri(null) }}
                title={t('fileViewer.previewFailed')}
              />
            </StateRegion>
          </StateRegion>
        ) : height > 0 && width > 0 ? (
          <ZoomableImage
            key={uri}
            accessibilityLabel={accessibilityLabel}
            bottomBalanceInset={bottomBalanceInset}
            height={height}
            onError={() => {
              setFailedUri(uri);
              onZoomChange?.(false);
            }}
            onZoomChange={onZoomChange}
            onLoad={onLoad}
            uri={uri}
            width={width}
          />
        ) : null}
      </ContentStack>
    </ArtifactPreviewTarget>
  );
}
