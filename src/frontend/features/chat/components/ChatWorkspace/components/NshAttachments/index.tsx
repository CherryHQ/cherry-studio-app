import type { NshPartBinding } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useLayoutEffect } from 'react';

import {
  fileEntryExtensionLabel,
  fileEntryPreviewKind,
  useImagePreview,
  useOpenFileEntry,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import { useFileTransfer } from '@/frontend/components/Message';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedFile } from '@/shared/contracts/file';
import type { FileEntryId } from '@/shared/data/types/file';

import { useConversationAttachment } from '../../../ConversationMessageContent';
import type { NshAttachment } from '../../utils/nshRows';

type Slot = { id: string; name: string; slot: string; bind: NshPartBinding };

// Temporary remote files do not have a managed thumbnail. Decode within the same
// bounds as the file preview cache. Only a thumbnail ever crosses the reader boundary.
async function thumbnail(uri: string, cached: boolean, signal: AbortSignal) {
  if (cached) return new File(uri).base64();
  const context = ImageManipulator.manipulate(uri, { maxHeight: 512, maxWidth: 512 });
  let image: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
  let temporary: File | undefined;
  try {
    image = await context.renderAsync();
    signal.throwIfAborted();
    const result = await image.saveAsync({ format: SaveFormat.WEBP, compress: 0.78, base64: true });
    temporary = new File(result.uri);
    return result.base64;
  } finally {
    image?.release();
    context.release();
    if (temporary?.exists) temporary.delete();
  }
}

function FileBinding({
  id,
  name,
  slot,
  bind,
  open,
  detail,
  uri,
  cached = false,
}: Slot & {
  open?: () => void;
  detail?: string;
  uri?: string;
  cached?: boolean;
}) {
  const { t } = useI18n();
  const press = useCommittedCallback(() => open?.());
  const disabled = !open;
  const preview = useQuery({
    queryKey: ['nsh-thumbnail', uri, cached],
    enabled: !!uri,
    networkMode: 'always',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (!uri || !uri.startsWith('file://')) return null;
      const data = await thumbnail(uri, cached, signal);
      return data ? 'data:image/webp;base64,' + data : null;
    },
  });
  const src = preview.data ?? undefined;
  const extension = fileEntryExtensionLabel({ filename: name });
  const category = t('filePreview.document');
  const status =
    detail ??
    (preview.isError || preview.data === null ? t('fileViewer.previewFailed') : undefined);
  useLayoutEffect(
    () =>
      bind(
        id,
        slot,
        {
          kind: 'file',
          label: name,
          extension,
          category,
          thumbnail: src,
          detail: status,
          disabled,
        },
        press,
      ),
    [bind, category, disabled, extension, id, name, press, src, slot, status],
  );
  return null;
}

function ManagedImage({
  file,
  ...props
}: Slot & { file: ResolvedFile; open: () => void; detail?: string }) {
  const preview = useImagePreview(file);
  const uri = preview.data?.previewUri;
  return <FileBinding {...props} uri={uri} cached={uri !== file.uri} />;
}

function Managed({ entryId, ...props }: Slot & { entryId: FileEntryId }) {
  const { data, isLoading, refetch } = useResolvedFile(entryId);
  const { openFileEntry } = useOpenFileEntry();
  const { transfer } = useFileTransfer(entryId);
  const { t } = useI18n();
  if (!data)
    return (
      <FileBinding
        {...props}
        detail={t(isLoading ? 'remoteAgent.loading' : 'filePreview.unavailable')}
        open={isLoading ? undefined : () => void refetch()}
      />
    );
  const file = {
    ...props,
    name: data.entry.filename,
    open: () => void openFileEntry(data),
    detail: transfer?.label,
  };
  return fileEntryPreviewKind(data.entry) === 'image' ? (
    <ManagedImage {...file} file={data} />
  ) : (
    <FileBinding {...file} />
  );
}

function Remote({ item, ...props }: Slot & { item: NonNullable<NshAttachment['remote']> }) {
  const { t } = useI18n();
  const { file, kind, result, opened, setOpened } = useConversationAttachment(item);
  const unavailable = result.isSuccess && !file;
  const detail = result.isError
    ? t('remoteAgent.loadFailed')
    : unavailable
      ? t('filePreview.unavailable')
      : opened || (kind === 'image' && result.isPending)
        ? t('remoteAgent.loading')
        : undefined;
  return (
    <FileBinding
      {...props}
      detail={detail}
      uri={kind === 'image' ? file?.uri : undefined}
      open={
        result.isError
          ? () => void result.refetch()
          : opened || unavailable
            ? undefined
            : () => setOpened(true)
      }
    />
  );
}

export function NshAttachments({
  id,
  bind,
  attachments,
}: Pick<Slot, 'id' | 'bind'> & { attachments: NshAttachment[] }) {
  return (
    <>
      {attachments.map(({ name, entryId, remote }, index) => {
        const slot = 'file:' + index;
        const props = { id, name, slot, bind };
        if (remote) return <Remote {...props} key={slot + remote.key} item={remote} />;
        return entryId ? <Managed {...props} key={slot + entryId} entryId={entryId} /> : null;
      })}
    </>
  );
}
