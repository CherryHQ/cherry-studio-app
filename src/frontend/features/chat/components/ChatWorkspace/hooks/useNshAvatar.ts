import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useQuery } from '@tanstack/react-query';
import { toByteArray } from 'base64-js';

import { inspectImage } from '@/shared/utils/inspectExportImage';
import { renderCherryIpAvatarSvg } from '@/shared/utils/renderCherryIpAvatarSvg';

import {
  prepareExportAgentAvatar,
  type ExportAgentAvatarInput,
} from '../../../share/prepareExportAgentAvatar';

/** The reader gets self-contained artwork only, never an Agent file path. */
export function useNshAvatar({ avatar, avatarUri, emoji }: ExportAgentAvatarInput) {
  const dark = useProductColorScheme() === 'dark';
  return useQuery({
    queryKey: ['chat', 'nsh-avatar', avatar, avatarUri, emoji, dark],
    networkMode: 'always',
    retry: false,
    queryFn: async ({ signal }) => {
      const art = await prepareExportAgentAvatar({ avatar, avatarUri, emoji }, signal);
      if (art.kind === 'emoji') return art.value;
      if (art.kind === 'image') {
        const { mediaType } = inspectImage(toByteArray(art.base64));
        return `data:${mediaType};base64,${art.base64}`;
      }
      const svg = renderCherryIpAvatarSvg(art.outfit, art.color, dark);
      return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    },
  }).data;
}
