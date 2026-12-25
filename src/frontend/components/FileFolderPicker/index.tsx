import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import {
  BottomSheet,
  Button,
  ContentState,
  Section,
  Typography,
  Glyph,
  FileTree,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useQuery } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';

import { useCreateFileFolder } from './useCreateFileFolder';

/**
 * Browse to a destination, then confirm the level being shown. The first level
 * is the library itself, so it needs no separate option.
 */
export function FileFolderPicker({
  excludedFolderId,
  selectedFolderId,
  isSaving = false,
  status,
  onClose,
  onSelect,
}: {
  excludedFolderId?: string;
  selectedFolderId?: string | null;
  isSaving?: boolean;
  status?: string;
  onClose: () => void;
  onSelect: (folderId: string | null) => void;
}) {
  const { t } = useI18n();
  const [folderId, setFolderId] = useState<string | null>(null);
  const query = useQuery('/files/folders');
  const { requestCreate, isCreating } = useCreateFileFolder(folderId);
  const folders = query.data ?? [];
  const currentFolder = folders.find((folder) => folder.id === folderId);
  const children = folders.filter(
    (folder) => folder.parentId === folderId && folder.id !== excludedFolderId,
  );
  const isUnavailable = query.isLoading || Boolean(query.error);
  const isCurrentLocation = selectedFolderId !== undefined && folderId === selectedFolderId;

  return (
    <BottomSheet
      backAction={
        folderId && !isSaving
          ? {
              accessibilityLabel: t('navigation.back'),
              onPress: () => setFolderId(currentFolder?.parentId ?? null),
            }
          : undefined
      }
      dismissible={!isSaving}
      footer={
        <ContentStack gap="item">
          {status ? (
            <Typography.Description accessibilityLiveRegion="polite">
              {status}
            </Typography.Description>
          ) : null}
          <Inline align="stretch" gap="item">
            <ContentStack size="fill">
              <Button
                disabled={isSaving || isCreating || isUnavailable}
                onPress={requestCreate}
                testID="file-folder-picker-create"
                variant="secondary"
              >
                {t('library.folders.create')}
              </Button>
            </ContentStack>
            <ContentStack size="fill">
              <Button
                disabled={isSaving || isCreating || isUnavailable || isCurrentLocation}
                loading={isSaving}
                onPress={() => onSelect(folderId)}
                testID="file-folder-picker-confirm"
              >
                {t(isCurrentLocation ? 'library.alreadyHere' : 'library.moveHere')}
              </Button>
            </ContentStack>
          </Inline>
        </ContentStack>
      }
      onClose={onClose}
      open
      size="large"
      testID="file-folder-picker"
      title={currentFolder?.name ?? t('library.root')}
    >
      <FileTree.List
        mode="destination"
        key={folderId ?? 'root'}
        data={query.error ? [] : children}
        extraData={{ isSaving, selectedFolderId }}
        keyExtractor={(folder) => folder.id}
        ListEmptyComponent={
          <FileTree.Feedback placement="destination">
            {query.isLoading ? (
              <ContentState.Loading title={t('library.loading')} />
            ) : query.error ? (
              <ContentState.Error
                title={t('library.loadFailed')}
                primaryAction={{ children: t('common.retry'), onPress: () => void query.refetch() }}
              />
            ) : (
              <ContentState.Empty title={t('library.folders.noChildren')} />
            )}
          </FileTree.Feedback>
        }
        renderItem={({ item }) => (
          <Section.Item
            accessibilityState={{ selected: selectedFolderId === item.id }}
            density="comfortable"
            disabled={isSaving}
            label={item.name}
            leading={<Glyph icon={FolderIcon} size="action" tone="muted" />}
            onPress={() => setFolderId(item.id)}
            showChevron
            testID={`file-folder-picker-${item.id}`}
            trailing={
              selectedFolderId === item.id ? (
                <Typography.Description numberOfLines={1}>
                  {t('library.currentLocation')}
                </Typography.Description>
              ) : undefined
            }
          />
        )}
      />
    </BottomSheet>
  );
}

export {
  FileWorkspaceFolderSheet,
  type FileWorkspaceFolderSheetProps,
} from './FileWorkspaceFolderSheet';
export { useCreateFileFolder } from './useCreateFileFolder';
