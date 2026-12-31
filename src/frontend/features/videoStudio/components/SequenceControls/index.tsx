import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import { Button } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { VideoBoard } from '@/shared/data/types/videoBoard';

import { duplicateClip, isClip, moveScene } from '../../utils/storyboard';
import { OrderButtons } from '../OrderButtons';

export function SequenceControls({
  title,
  board,
  index,
  onEdit,
  onReplace,
}: {
  title: string;
  board: VideoBoard;
  index: number;
  onEdit: (board: VideoBoard) => void;
  onReplace: (id: string) => void;
}) {
  const { t } = useI18n();
  const item = board.sequence[index];
  return (
    <Inline gap="tight" wrap>
      <OrderButtons
        title={title}
        index={index}
        count={board.sequence.length}
        onMove={(to) => onEdit(moveScene(board, index, to))}
      />
      {isClip(item) ? (
        <Button
          size="sm"
          variant="ghost"
          icon={<CopyIcon />}
          accessibilityLabel={[t('common.copy'), title].join(' ')}
          onPress={() => onEdit(duplicateClip(board, item))}
        />
      ) : null}
      <Button size="sm" variant="ghost" onPress={() => onReplace(item.id)}>
        <Button.Label>{t('videoStudio.replace')}</Button.Label>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon={<TrashIcon />}
        accessibilityLabel={[t('common.remove'), title].join(' ')}
        onPress={() =>
          onEdit({ ...board, sequence: board.sequence.filter((value) => value !== item) })
        }
      />
    </Inline>
  );
}
