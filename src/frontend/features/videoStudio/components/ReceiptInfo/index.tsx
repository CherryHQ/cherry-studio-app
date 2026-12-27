import { Section, Typography } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';

export function ReceiptInfo({ source, showInputs }: { source: Creation; showInputs: boolean }) {
  const { t, format } = useI18n();
  return (
    <Section title={format.dateTime(new Date(source.createdAt))}>
      <Section.Item label={source.modelId ?? source.providerId} description={source.providerId} />
      <Section.Item
        label={t('painting.focus.info.prompt')}
        description={<Typography.Body selectable>{source.prompt}</Typography.Body>}
      />
      {showInputs
        ? source.files.input.map((fileEntryId, i) => (
            <ReceiptInput key={fileEntryId} id={fileEntryId} index={i + 1} />
          ))
        : null}
    </Section>
  );
}

function ReceiptInput({ id, index }: { id: string; index: number }) {
  const { t, format } = useI18n();
  const router = useRouter();
  const { data, isLoading } = useQuery('/files/entries/:id', { params: { id } });
  return (
    <Section.Item
      label={[t('videoStudio.input'), format.number(index)].join(' ')}
      description={
        data?.filename ?? t(isLoading ? 'fileViewer.loading' : 'filePreview.unavailable')
      }
      onPress={data ? () => router.push(destinations.file({ fileEntryId: id })) : undefined}
      showChevron={!!data}
    />
  );
}
