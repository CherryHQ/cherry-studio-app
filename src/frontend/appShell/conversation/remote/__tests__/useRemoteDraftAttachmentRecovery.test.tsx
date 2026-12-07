import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';

import type { AttachmentPreparation } from '../remoteContracts';
import { useRemoteDraftAttachmentRecovery } from '../useRemoteDraftAttachmentRecovery';

const mockGetUri = jest.fn();
const mockSetAttachments = jest.fn();
const mockAttachments: readonly ComposerAttachmentDraft[] = [];
jest.mock('@/frontend/data', () => ({ useBackendModule: () => ({ getUri: mockGetUri }) }));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerActions: () => ({ setAttachments: mockSetAttachments }),
  useComposerAttachments: () => mockAttachments,
}));

const fileId = '00000000-0000-7000-8000-000000000001';

function preparation(key: string): AttachmentPreparation {
  return {
    availability: { state: 'enabled' },
    stage: jest.fn(),
    draft: {
      id: key,
      key,
      items: [
        {
          fileEntryId: fileId,
          name: key + '.png',
          mediaType: 'image/png',
          attachmentId: key,
          sent: 1,
          total: 1,
          state: 'ready',
        },
      ],
    },
  };
}

test('ignores delayed recovery from another draft and recovers again when revisiting a draft', async () => {
  const onMissing = jest.fn();
  function Probe({ draftKey, prepared }: { draftKey: string; prepared?: AttachmentPreparation }) {
    useRemoteDraftAttachmentRecovery(draftKey, prepared, onMissing);
    return null;
  }
  const a = preparation('A');
  const b = preparation('B');
  const delayed = Promise.withResolvers<string | undefined>();
  mockGetUri.mockReturnValueOnce(delayed.promise).mockResolvedValue('file:///stored.png');
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe draftKey="A" prepared={a} />);
  });
  await act(async () => renderer.update(<Probe draftKey="B" prepared={b} />));
  await act(async () => delayed.resolve(undefined));
  expect(mockSetAttachments).toHaveBeenCalledTimes(1);
  expect(mockSetAttachments).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'B.png' })]);
  expect(onMissing).not.toHaveBeenCalled();

  act(() => renderer.update(<Probe draftKey="A" />));
  await act(async () => renderer.update(<Probe draftKey="B" prepared={b} />));
  expect(mockSetAttachments).toHaveBeenCalledTimes(2);
  await act(async () => renderer.update(<Probe draftKey="B" prepared={b} />));
  expect(mockSetAttachments).toHaveBeenCalledTimes(2);
  act(() => renderer.unmount());
});
