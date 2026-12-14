import { ImageSelectionGrid } from '@cherrystudio/ui/components';
import { usePreventRemove } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { mainHeaderRowHeight, RouteHeader } from '@/frontend/appShell/header';
import { resolveHeaderContentInset, useFocusedBackPress } from '@/frontend/appShell/navigation';
import { FileEntryPreview } from '@/frontend/components/FileEntryPreview';
import { orderedSelection, toggleSelection } from '@/frontend/components/Selection';

export function PaintingImageSelection({
  fileIds,
  initialId,
  onClose,
  onShare,
}: {
  fileIds: readonly string[];
  initialId?: string;
  onClose(): void;
  onShare(ids: readonly string[]): void;
}) {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const [ids] = useState(() => [...new Set(fileIds)]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(initialId && ids.includes(initialId) ? [initialId] : []),
  );
  const fallbackHeaderHeight = top + mainHeaderRowHeight;
  const topInset = Math.max(
    resolveHeaderContentInset(useHeaderHeight(), fallbackHeaderHeight),
    fallbackHeaderHeight,
  );
  const toggle = useCallback(
    (id: string) => setSelected((current) => toggleSelection(current, id)),
    [],
  );
  useFocusedBackPress(onClose);
  usePreventRemove(true, onClose);
  const allSelected = selected.size === ids.length;
  return (
    <ImageSelectionGrid
      ids={ids}
      selected={selected}
      onToggle={toggle}
      topInset={topInset}
      header={
        <RouteHeader
          title={t('sharing.selectImages')}
          selection={{ onExit: onClose, selectedCount: selected.size }}
        />
      }
      getLabel={(index) => t('sharing.selectImage', { index: index + 1 })}
      renderImage={renderImage}
      actions={{
        toggleLabel: t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll'),
        confirmLabel: t('common.share'),
        disabled: !selected.size,
        onToggleAll: () => setSelected(allSelected ? new Set() : new Set(ids)),
        onConfirm: () => onShare(orderedSelection(selected, ids)),
      }}
    />
  );
}

function renderImage(id: string, size: number) {
  return <FileEntryPreview entryId={id} size={size} />;
}
