import { WebSurface, type ImagePage, ImagePages } from '@cherrystudio/ui/components';
import { useMemo } from 'react';

export type ArtifactImagePage = ImagePage;
export function ArtifactImagePages({
  images,
  onError,
  onZoomChange,
  width,
}: {
  images: readonly ArtifactImagePage[];
  onError(): void;
  onZoomChange?(isZoomed: boolean): void;
  width: number;
}) {
  return (
    <ImagePages
      images={images}
      onError={onError}
      onZoomChange={onZoomChange}
      width={width}
      renderLongImage={(image) => <LongImage image={image} width={width} onError={onError} />}
    />
  );
}

function LongImage({
  image,
  width,
  onError,
}: {
  image: ArtifactImagePage;
  width: number;
  onError: () => void;
}) {
  const singleSource = useMemo(() => ({ uri: image.uri }), [image.uri]);
  return (
    <WebSurface.LongImage
      accessibilityLabel={image.label}
      allowingReadAccessToURL={singleSource.uri}
      allowFileAccess
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      injectedJavaScript={`(function(){try{
          var viewport=document.createElement('meta');viewport.name='viewport';
          viewport.content='width=device-width,initial-scale=1';document.head.appendChild(viewport);
          document.documentElement.style.cssText='margin:0;padding:0;width:100%';
          document.body.style.cssText='margin:0;padding:0;width:100%';
          var image=document.images[0];
          image.style.cssText='display:block;width:100%;height:auto;max-width:none;margin:0';
          image.decode().catch(function(){window.ReactNativeWebView.postMessage('image-error');});
        }catch(error){window.ReactNativeWebView.postMessage('image-error');}})();true;`}
      javaScriptCanOpenWindowsAutomatically={false}
      onContentProcessDidTerminate={onError}
      onError={onError}
      onMessage={({ nativeEvent }) => {
        if (nativeEvent.data === 'image-error') onError();
      }}
      onRenderProcessGone={onError}
      onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || url === singleSource.uri}
      originWhitelist={['about:blank', 'file://*']}
      source={singleSource}
      width={width}
    />
  );
}
