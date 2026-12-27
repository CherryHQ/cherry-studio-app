import { useQuery } from '@tanstack/react-query';

import type { VideoTransfer } from '@/shared/contracts/videoTransfer';

import { useBackendModule } from '../BackendProvider';
import { queryKeys } from '../queryKeys';

export function useTransferReview(request: VideoTransfer) {
  const transfer = useBackendModule('videoTransfer');
  return useQuery({
    queryKey: queryKeys.files.videoTransfer(request),
    queryFn: ({ signal }) => transfer.review(request, signal),
    meta: { fileEntryIds: request.composition.clips.map((item) => item.fileId) },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  });
}
