import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';

import { RouteHeader, type HeaderToolbarAction } from '@/frontend/appShell/header';
import { useI18n } from '@/frontend/i18n';

import type { useStudioDocument } from '../../hooks/useStudioDocument';
import type { useStudioNavigation } from '../../hooks/useStudioNavigation';

export function StudioHeader({
  nav,
  document,
  onSave,
  running,
}: {
  nav: ReturnType<typeof useStudioNavigation>;
  document: ReturnType<typeof useStudioDocument>;
  onSave(copy?: boolean): void;
  running: number;
}) {
  const { t, format } = useI18n();
  const { page } = nav;
  const { board, busy, dirty, rename } = document;
  const titles = {
    home: t('settings.provider.models.classification.videoGeneration'),
    canvas: board.title + (dirty ? ' •' : ''),
    assets: t('videoStudio.assets'),
    preview: t('filePreview.openWith'),
    nodes: t('videoStudio.nodes'),
    trim: t('videoStudio.trim'),
    transfer: t('videoStudio.transfer'),
    movie: t('videoStudio.exportMovie'),
    playlist: t('videoStudio.playlist'),
    timeline: t('videoStudio.timeline'),
    scenes: t('videoStudio.fromBoard'),
    pickClip: t('videoStudio.assets'),
    clip: t('videoStudio.clip'),
    talk: t('navigation.chat'),
    tasks: t('videoStudio.tasks'),
    history: t('videoStudio.history'),
    remix: t('videoStudio.chooseRole'),
    compare: t('videoStudio.compare'),
    take: t('videoStudio.task'),
    review: t('videoStudio.review'),
    add: t('videoStudio.add'),
    image: t('painting.input.generate'),
    text: t('videoStudio.text'),
    video: t('videoStudio.addVideo'),
    port: t('videoStudio.links'),
    connect: t('videoStudio.links'),
  };
  const right: HeaderToolbarAction[] = [];
  if (
    page.kind === 'talk' ||
    page.kind === 'home' ||
    page.kind === 'canvas' ||
    page.kind === 'assets'
  )
    right.push({
      key: 'tasks',
      type: 'label',
      label: [t('videoStudio.tasks'), running ? format.number(running) : undefined]
        .filter(Boolean)
        .join(' '),
      testID: 'video-tasks-open',
      onPress: () => nav.push({ kind: 'tasks' }),
    });
  if (page.kind === 'canvas' || page.kind === 'home' || page.kind === 'timeline') {
    if (page.kind !== 'home' || dirty)
      right.push({
        key: 'save',
        type: 'label',
        label: t(busy ? 'common.saving' : 'common.save'),
        disabled: busy,
        onPress: () => onSave(),
        testID: 'video-save',
      });
    if (page.kind === 'canvas')
      right.push({
        key: 'more',
        type: 'menu',
        accessibilityLabel: t('common.more'),
        icon: EllipsisIcon,
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        items: [
          {
            id: 'nodes',
            label: t('videoStudio.nodes'),
            onPress: () => nav.push({ kind: 'nodes' }),
          },
          { id: 'timeline', label: t('videoStudio.timeline'), onPress: nav.showTimeline },
          { id: 'rename', label: t('common.rename'), onPress: rename },
          {
            id: 'copy',
            label: t('videoStudio.saveCopy'),
            disabled: busy,
            onPress: () => onSave(true),
          },
        ],
      });
  }
  return (
    <RouteHeader
      title={titles[page.kind]}
      onBack={nav.local ? nav.back : undefined}
      rightActions={right}
    />
  );
}
