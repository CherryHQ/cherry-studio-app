import { useToast } from '@cherrystudio/ui/components';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { FileSharingError, useSaveImagesToPhotos } from '@/frontend/appShell/fileExport';
import { retainShareOperation } from '@/frontend/appShell/sharing';
import { type AsyncActionContext, useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { loggerService } from '@/shared/core/logger/LoggerService';

const logger = loggerService.withContext('FileSharing');

type DeliveryKind = 'share' | 'save' | 'save-photos';
type DeliveryContext = AsyncActionContext<DeliveryKind>;
type PhotoReader = (signal: AbortSignal) => Promise<readonly { uri: string }[]>;

export function useShareDelivery(requestId: string) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const delivery = useAsyncAction<DeliveryKind>();
  const savePhotos = useSaveImagesToPhotos();
  const photoSaveRevision = useRef(0);

  function runDelivery<T>(kind: DeliveryKind, deliver: (context: DeliveryContext) => Promise<T>) {
    return delivery.run((context) => retainShareOperation(requestId, deliver(context)), { kind });
  }

  async function performDelivery(
    kind: 'share' | 'save',
    saveToLibrary: boolean,
    deliver: (context: DeliveryContext) => Promise<void>,
  ) {
    const outcome = await runDelivery(kind, deliver);
    if (outcome.status === 'completed' && saveToLibrary) {
      toast.show({ label: t('sharing.savedToLibrary'), variant: 'success' });
    } else if (outcome.status === 'failed') {
      logger.warn('File share delivery failed', outcome.error as Error, { kind });
      toast.show({
        label: t(
          outcome.error instanceof FileSharingError
            ? 'fileViewer.shareUnavailable'
            : 'documentExport.deliveryFailed',
        ),
        variant: 'danger',
      });
    }
  }

  function saveDeliveryPhotos(
    { signal, isCurrent }: DeliveryContext,
    options: {
      kind: 'save' | 'save-photos';
      revision: number;
      read: PhotoReader;
      beforeResume?: () => void;
    },
  ) {
    return savePhotos(async (photoSignal) => {
      if (signal.aborted || options.revision !== photoSaveRevision.current) return null;
      const read = (deliverySignal: AbortSignal) =>
        retainShareOperation(
          requestId,
          readLinkedPhotos(deliverySignal, photoSignal, options.read),
        );
      if (isCurrent()) return read(signal);

      const outcome = await delivery.run(
        ({ signal: deferredSignal }) => {
          options.beforeResume?.();
          return read(deferredSignal);
        },
        { kind: options.kind },
      );
      if (outcome.status === 'failed') throw outcome.error;
      return outcome.status === 'completed' ? outcome.value : null;
    });
  }

  return {
    isPending: delivery.isRunning,
    getDeliveryState: delivery.getState,
    cancelDelivery: delivery.cancel,
    photoSaveRevision,
    performDelivery,
    runDelivery,
    saveDeliveryPhotos,
  };
}

async function readLinkedPhotos(signal: AbortSignal, photoSignal: AbortSignal, read: PhotoReader) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  photoSignal.addEventListener('abort', abort, { once: true });
  if (signal.aborted || photoSignal.aborted) controller.abort();
  try {
    controller.signal.throwIfAborted();
    return await read(controller.signal);
  } finally {
    signal.removeEventListener('abort', abort);
    photoSignal.removeEventListener('abort', abort);
  }
}
