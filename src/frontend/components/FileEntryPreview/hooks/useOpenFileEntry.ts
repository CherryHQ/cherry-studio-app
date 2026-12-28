import { openFilePreview, useToast } from '@cherrystudio/ui/components';
import { useCurrentRouteInfo, useLocalSearchParams, useRouter } from 'expo-router';

import {
  finishImagePreviewEditRequest,
  useImagePreviewEditRequest,
  type ReplacePreviewImage,
} from '@/frontend/appShell/imagePreview';
import {
  parseChatPreviewSource,
  parseChatRoute,
  type ChatRouteParamsInput,
  type ChatTarget,
} from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useLibraryMasterDetail } from '@/frontend/appShell/pane/state';
import { useFileActions } from '@/frontend/appShell/sharing';
import { useI18n } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { FilePreviewSource, ResolvedFile } from '@/shared/contracts/file';
import type { FileExportOptions } from '@/shared/contracts/fileExport';
import { canEditFileImage } from '@/shared/contracts/fileImageEdit';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { resolveFilePresentation, toFilePreviewFile } from '../utils/fileEntryPresentation';

const logger = loggerService.withContext('FileEntryPreview');

/** Where a file opened: beside chat, on its own page, or in another app. */
export type FileEntryOpenTarget = 'pane' | 'route' | 'system';

/** Shared by cards and the viewer's explicit system-open escape hatch. */
export function useOpenFileEntry(options: FileExportOptions = {}) {
  const router = useRouter();
  // A retained row belongs to its own route even when another tab is in front.
  const pathname = useCurrentRouteInfo()?.pathname;
  const params = useLocalSearchParams<ChatRouteParamsInput & { sourceChat?: string | string[] }>();
  const { t } = useI18n();
  const { toast } = useToast();
  const { exportFile } = useFileActions(options);
  const requestImageEdit = useImagePreviewEditRequest();
  const masterDetail = useLibraryMasterDetail();

  const openFileEntryWithSystem = async ({ entry, uri }: FilePreviewSource) => {
    try {
      const exported = await exportFile({ entry, uri });
      // The recipient may read after the chooser closes; the OS owns this cache copy's lifetime.
      await openFilePreview({
        file: toFilePreviewFile(
          { ...entry, filename: exported.filename, mediaType: exported.mediaType },
          exported.uri,
        ),
        labels: {
          openWith: t('filePreview.openWith'),
          unavailable: t('filePreview.unavailable'),
        },
      });
    } catch (error) {
      logger.warn('File preview operation failed', error as Error, {
        fileEntryId: entry.id,
        operation: 'open',
      });
      toast.show({ label: t('filePreview.openFailed'), variant: 'danger' });
    }
  };

  const openFileEntry = (
    file: ResolvedFile,
    replaceImage?: ReplacePreviewImage,
    openOptions?: { allowOutsideList?: boolean },
  ): FileEntryOpenTarget => {
    if (resolveFilePresentation(file.entry).open === 'system') {
      void openFileEntryWithSystem(file);
      return 'system';
    }
    const imageEditRequestId =
      replaceImage && canEditFileImage(file.entry.mediaType)
        ? requestImageEdit(file.entry.id, replaceImage)
        : undefined;
    // In wide Files Master-Detail, tapping an entry updates the live right preview pane.
    // Chat attachments and compact libraries always push the standalone file viewer route.
    if (masterDetail?.isMasterDetail) {
      if (openOptions?.allowOutsideList) {
        masterDetail.selectFile(file.entry.id, { allowOutsideList: true });
      } else {
        masterDetail.selectFile(file.entry.id);
      }
      return 'pane';
    }
    const sourceChat = resolveSourceChat(pathname, params);
    try {
      router.push(
        destinations.file({
          fileEntryId: file.entry.id,
          ...(imageEditRequestId ? { imageEditRequestId } : {}),
          sourceChat,
        }),
      );
    } catch (error) {
      if (imageEditRequestId) finishImagePreviewEditRequest(imageEditRequestId);
      throw error;
    }
    return 'route';
  };

  return { openFileEntry, openFileEntryWithSystem };
}

/** The chat a preview returns to: the chat page itself, or the chat a library page came from. */
function resolveSourceChat(
  pathname: string | undefined,
  params: ChatRouteParamsInput & { sourceChat?: string | string[] },
): ChatTarget | undefined {
  if (pathname !== '/') return parseChatPreviewSource(getSingleRouteParam(params.sourceChat));
  const chat = parseChatRoute(params);
  return chat.status === 'ready' ? chat.target : undefined;
}
