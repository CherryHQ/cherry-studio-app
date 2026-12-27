import { Section } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';

import { useAssetImport } from '../../hooks/useAssetImport';
import type { StudioAsset } from '../../utils/assets';

export function NewNode({
  onNew,
  onImport,
  onBrowse,
  children,
}: {
  onNew(kind: 'video' | 'text'): void;
  onImport(assets: StudioAsset[]): void;
  onBrowse(): void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { pick, busy } = useAssetImport(onImport);
  return (
    <ScrollPage gap="group">
      <Section title={t('videoStudio.add')}>
        <Section.Item
          label={t('videoStudio.addVideo')}
          disabled={busy}
          onPress={() => onNew('video')}
          showChevron
          testID="video-add-draft"
        />
        <Section.Item
          label={t('videoStudio.text')}
          disabled={busy}
          onPress={() => onNew('text')}
          showChevron
        />
        {children}
      </Section>
      <Section title={t('videoStudio.assets')}>
        <Section.Item
          label={t('videoStudio.local')}
          disabled={busy}
          showChevron
          onPress={onBrowse}
        />
        <Section.Item
          label={t('settings.chatBackground.choose')}
          disabled={busy}
          onPress={() => void pick('photos')}
          showChevron
        />
        <Section.Item
          label={t('videoStudio.pickFiles')}
          disabled={busy}
          onPress={() => void pick('files')}
          showChevron
        />
      </Section>
    </ScrollPage>
  );
}
