import { ExportPreview, WebSurface } from '@cherrystudio/ui/components';
import { useEffect, useMemo, useRef } from 'react';
import type { WebView } from 'react-native-webview';

import type { ExportImageLayout } from '@/shared/contracts/documentExport';

import { imageMeasurementScript } from '../../utils/imageCaptureScripts';
import {
  imagePagePlan,
  IMAGE_LAYOUT_WIDTH,
  IMAGE_PAGE_TOP_INSET,
  type ImagePageSlice,
} from '../../utils/imagePagePlan';

type DocumentPageProps = {
  html: string;
  page: ImagePageSlice;
  width: number;
  height: number;
  bottomInset: number;
  isImage: boolean;
  layout: ExportImageLayout;
  onPages(pages: readonly ImagePageSlice[]): void;
  onError(error?: unknown): void;
};

export function DocumentPagePreview({
  html,
  page,
  width: frameWidth,
  height: frameHeight,
  bottomInset,
  isImage,
  layout,
  onPages,
  onError,
}: DocumentPageProps) {
  const topInset = layout === 'single' ? 0 : IMAGE_PAGE_TOP_INSET;
  const pageHeight = page.height + topInset;
  const isPagedImage = isImage && layout === 'pages';
  return (
    <ExportPreview.Viewport
      width={frameWidth}
      height={frameHeight}
      bottomInset={bottomInset}
      sourceWidth={IMAGE_LAYOUT_WIDTH}
      pageHeight={isPagedImage ? pageHeight : undefined}
    >
      {({ scale, style }) => (
        <PageContent
          html={html}
          page={page}
          layout={layout}
          bottomInset={bottomInset}
          isImage={isImage}
          isPagedImage={isPagedImage}
          topInset={topInset}
          scale={scale}
          viewport={style}
          onPages={onPages}
          onError={onError}
        />
      )}
    </ExportPreview.Viewport>
  );
}

function PageContent({
  html,
  page,
  layout,
  bottomInset,
  isImage,
  isPagedImage,
  topInset,
  scale,
  viewport,
  onPages,
  onError,
}: Omit<DocumentPageProps, 'width' | 'height'> & {
  isPagedImage: boolean;
  topInset: number;
  scale: number;
  viewport: { width: number; height: number };
}) {
  const web = useRef<WebView<object>>(null);
  const source = useMemo(() => ({ html }), [html]);
  // Preview-only clearance never changes the main element measured for exported pages.
  const position = isPagedImage
    ? `document.documentElement.style.overflow='hidden';document.body.style.cssText='margin:0;overflow:hidden;height:100%';var main=document.querySelector('main');if(main){main.style.cssText='position:absolute;left:0;top:${topInset - page.top}px;width:${IMAGE_LAYOUT_WIDTH}px;max-width:none;margin:0'}true;`
    : `document.body.style.paddingBottom='${bottomInset / scale}px';true;`;
  useEffect(() => {
    web.current?.injectJavaScript(position);
  }, [position]);
  // iOS also sends a process termination event when a page is removed normally.
  const fail = (error?: unknown) => {
    if (web.current) onError(error);
  };
  return (
    <WebSurface.Fixed
      ref={web}
      source={source}
      originWhitelist={['*']}
      scrollEnabled={!isPagedImage}
      showsVerticalScrollIndicator={isImage && layout === 'single'}
      injectedJavaScript={`${position}${isImage ? imageMeasurementScript(1, layout) : ''}`}
      onContentProcessDidTerminate={fail}
      onError={fail}
      onHttpError={fail}
      onRenderProcessGone={fail}
      onShouldStartLoadWithRequest={(request) =>
        request.url === 'about:blank' || request.url.startsWith('data:')
      }
      onMessage={(event) => {
        if (!isImage || !web.current) return;
        try {
          const measurement = JSON.parse(event.nativeEvent.data);
          if (measurement.error) {
            onError();
            return;
          }
          if (measurement.phase !== 'measure') return;
          onPages(imagePagePlan(measurement, layout));
          if (isPagedImage) web.current?.injectJavaScript(position);
        } catch (error) {
          onError(error);
        }
      }}
      viewport={viewport}
    />
  );
}
