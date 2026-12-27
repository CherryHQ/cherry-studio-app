import { Button, ContentState, Section, Tabs } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import type { useVideoTasks } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import { videoPrompt } from '@/shared/data/types/video';

import { describeTask } from '../../utils/taskState';

export function TaskList({
  jobs,
  onOpen,
  onHistory,
}: {
  jobs: ReturnType<typeof useVideoTasks>;
  onOpen(id: string): void;
  onHistory(): void;
}) {
  const { t, format } = useI18n();
  const [filter, setFilter] = useState<'all' | 'active' | 'attention'>('all');
  const tasks = [...jobs.tasks.values()]
    .filter(
      (task) =>
        filter === 'all' ||
        (filter === 'active' ? task.active : !task.active && task.job.status !== 'completed'),
    )
    .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt));
  return (
    <ScrollPage gap="group" testID="video-tasks">
      <Button variant="secondary" onPress={onHistory} testID="video-history-open">
        <Button.Label>{t('videoStudio.history')}</Button.Label>
      </Button>
      <Tabs
        value={filter}
        onValueChange={setFilter}
        items={[
          { value: 'all', label: t('library.filter.all') },
          { value: 'active', label: t('videoStudio.active') },
          { value: 'attention', label: t('videoStudio.attention') },
        ]}
      />
      {jobs.isLoading ? <ContentState.Loading /> : null}
      {jobs.error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void jobs.refresh() }}
        />
      ) : null}
      {tasks.length ? (
        <Section>
          {tasks.map((task) => (
            <Section.Item
              key={task.intentId}
              label={videoPrompt(task.request) || task.request.uniqueModelId}
              description={[
                describeTask(t, format, task),
                format.dateTime(new Date(task.job.createdAt)),
              ].join(' · ')}
              onPress={() => onOpen(task.intentId)}
              showChevron
            />
          ))}
        </Section>
      ) : !jobs.error && !jobs.isLoading ? (
        <ContentState.Empty title={t('videoStudio.noTasks')} />
      ) : null}
      {tasks.length ? (
        <Button variant="secondary" onPress={() => void jobs.refresh()}>
          <Button.Label>{t('videoStudio.refresh')}</Button.Label>
        </Button>
      ) : null}
    </ScrollPage>
  );
}
