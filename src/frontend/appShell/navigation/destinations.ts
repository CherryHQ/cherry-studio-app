import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { parseChatPreviewSource, chatRouteParams, type ChatTarget } from './chat/chatRoute';
import { providerRoutes } from './providerSetupRoute';

export type DeviceConnectionsBaseRoute = '/devices' | '/settings/device-connections';

export function parseFileRoute(
  params: Partial<
    Record<
      'fileEntryId' | 'sourceChat' | 'imageEditRequestId' | 'previewRequestId',
      string | string[]
    >
  >,
) {
  return {
    sourceChat: parseChatPreviewSource(getSingleRouteParam(params.sourceChat)),
    imageEditRequestId: getSingleRouteParam(params.imageEditRequestId),
    previewRequestId: getSingleRouteParam(params.previewRequestId),
    entryId: FileEntryIdSchema.safeParse(getSingleRouteParam(params.fileEntryId)),
  };
}

export const destinations = {
  agentCreationReturn(template?: { id: string; language: string }) {
    const route = '/agents/new?startChat=true';
    return template
      ? `${route}&templateId=${encodeURIComponent(template.id)}&templateLanguage=${encodeURIComponent(template.language)}`
      : route;
  },
  provider: providerRoutes,
  agentEditor(params: { agentId: string }) {
    return { pathname: '/agents/[agentId]/edit', params } as const;
  },
  createAgent({
    startChat,
    ...params
  }: {
    startChat?: boolean;
    templateId?: string;
    templateLanguage?: string;
  } = {}) {
    return {
      pathname: '/agents/new',
      params: { ...params, ...(startChat && { startChat: 'true' }) },
    } as const;
  },
  file({
    sourceChat,
    ...params
  }: {
    fileEntryId: string;
    previewRequestId?: string;
    imageEditRequestId?: string;
    sourceChat?: ChatTarget;
  }) {
    return {
      pathname: '/files/[fileEntryId]',
      params: {
        ...params,
        ...(sourceChat && { sourceChat: JSON.stringify(chatRouteParams(sourceChat)) }),
      },
    } as const;
  },
  videoStudio(source?: { fileEntryId: string; sourceChat?: ChatTarget }) {
    return {
      pathname: '/video-studio',
      params: source
        ? {
            fileEntryId: source.fileEntryId,
            ...(source.sourceChat && {
              sourceChat: JSON.stringify(chatRouteParams(source.sourceChat)),
            }),
          }
        : undefined,
    } as const;
  },
  painting(params?: { paintingId: string; fileEntryId?: string } | { boardId: string }) {
    return { pathname: '/paintings', params } as const;
  },
  paintingReturn(paintingId?: string) {
    const { pathname } = destinations.painting();
    return paintingId === undefined
      ? pathname
      : `${pathname}?paintingId=${encodeURIComponent(paintingId)}`;
  },
  deviceReturn(connectionId: string, base: DeviceConnectionsBaseRoute) {
    return `${base}/${encodeURIComponent(connectionId)}`;
  },
  pair(base: DeviceConnectionsBaseRoute) {
    return `${base}/pair` as const;
  },
  device(
    params: { connectionId: string },
    base: DeviceConnectionsBaseRoute = '/settings/device-connections',
  ) {
    return { pathname: `${base}/[connectionId]`, params } as const;
  },
  scan(
    params: { connectionId?: string } = {},
    base: DeviceConnectionsBaseRoute = '/settings/device-connections',
  ) {
    return { pathname: `${base}/scan`, params } as const;
  },
};
