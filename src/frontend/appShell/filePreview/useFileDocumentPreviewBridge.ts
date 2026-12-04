import { FILE_PREVIEW_PAGE_GLOBAL } from '@cherrystudio/file-preview-webview/protocol';
import { type RefObject, useEffect, useRef } from 'react';
import type { WebView } from 'react-native-webview';

import { FilePreviewBridge, type FilePreviewBridgeOptions } from './filePreviewBridge';

function deliver(view: WebView | null, message: string) {
  view?.injectJavaScript(`window.${FILE_PREVIEW_PAGE_GLOBAL}.receive(${message});true;`);
}

/** Owns one document's byte reader and the render message for the attached page. */
export function useFileDocumentPreviewBridge(
  view: RefObject<WebView | null>,
  {
    fileUri,
    revision,
    pdfResources,
    render,
  }: Omit<FilePreviewBridgeOptions, 'send' | 'openFile' | 'yieldToEventLoop'> & {
    render: string;
  },
) {
  const bridge = useRef<FilePreviewBridge | null>(null);
  const ready = useRef(false);
  const latestRender = useRef(render);
  useEffect(() => {
    const reader = new FilePreviewBridge({
      fileUri,
      revision,
      pdfResources,
      send: (message) => deliver(view.current, JSON.stringify(message)),
    });
    bridge.current = reader;
    return () => {
      reader.dispose();
      if (bridge.current === reader) bridge.current = null;
    };
  }, [fileUri, pdfResources, revision, view]);

  useEffect(() => {
    latestRender.current = render;
    if (ready.current) deliver(view.current, render);
  }, [render, view]);

  return {
    notifyReady() {
      ready.current = true;
      deliver(view.current, latestRender.current);
    },
    resetReady() {
      ready.current = false;
    },
    handle(message: Parameters<FilePreviewBridge['handle']>[0]) {
      bridge.current?.handle(message);
    },
  };
}
