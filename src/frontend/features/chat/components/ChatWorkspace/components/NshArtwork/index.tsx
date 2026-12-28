import type { NshPartBinding } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useQuery } from '@tanstack/react-query';
import { fromByteArray } from 'base64-js';
import { Asset } from 'expo-asset';
import { memo, useLayoutEffect } from 'react';

import type { MessageListItem } from '@/frontend/components/Message';
import { useProviderAvatar } from '@/frontend/hooks/useProviderAvatar';
import { resolveModelIconSources } from '@/frontend/utils/modelIcons';
import { renderCherryIpAvatarSvg } from '@/shared/utils/renderCherryIpAvatarSvg';

import {
  prepareExportAgentAvatar,
  readAvatarImageBase64,
} from '../../../../share/prepareExportAgentAvatar';
import type { AssistantMessagePresentation } from '../ChatMessage';

function raster(base64: string) {
  const type = base64.startsWith('iVBOR') ? 'png' : base64.startsWith('/9j/') ? 'jpeg' : 'webp';
  return 'data:image/' + type + ';base64,' + base64;
}

export const NshArtwork = memo(function NshArtwork({
  id,
  bind,
  presentation,
  model,
}: {
  id: string;
  bind: NshPartBinding;
  presentation: AssistantMessagePresentation;
  model?: MessageListItem['model'];
}) {
  const theme = useProductColorScheme();
  const { avatar, avatarUri, emoji } = presentation;
  const agent = useQuery({
    queryKey: ['nsh-agent-artwork', avatar, avatarUri, emoji, theme],
    queryFn: async ({ signal }) => {
      const image = await prepareExportAgentAvatar({ avatar, avatarUri, emoji }, signal);
      if (image.kind === 'emoji') return { label: image.value };
      if (image.kind === 'image') return { label: '', thumbnail: raster(image.base64) };
      const svg = renderCherryIpAvatarSvg(image.outfit, image.color, theme === 'dark');
      return {
        label: '',
        thumbnail: 'data:image/svg+xml;base64,' + fromByteArray(new TextEncoder().encode(svg)),
      };
    },
    staleTime: Infinity,
    gcTime: 0,
    networkMode: 'always',
  }).data;
  const icons = model && resolveModelIconSources(model.modelId, model.providerId);
  const source = icons?.iconSource?.[theme];
  const provider = useProviderAvatar(icons?.isProviderFallback ? model?.providerId : undefined);
  const logo = useQuery({
    queryKey: ['nsh-model-artwork', source, provider],
    enabled: !!source || !!provider,
    queryFn: async ({ signal }) => {
      const uri = provider ?? (source ? (await Asset.loadAsync([source]))[0]?.localUri : undefined);
      const image = uri ? await readAvatarImageBase64(uri, signal) : undefined;
      return image ? raster(image) : null;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  }).data;
  useLayoutEffect(
    () => (agent ? bind(id, 'author', { kind: 'avatar', ...agent }) : undefined),
    [agent, id, bind],
  );
  useLayoutEffect(
    () => (logo ? bind(id, 'model', { kind: 'avatar', label: '', thumbnail: logo }) : undefined),
    [logo, id, bind],
  );
  return null;
});
