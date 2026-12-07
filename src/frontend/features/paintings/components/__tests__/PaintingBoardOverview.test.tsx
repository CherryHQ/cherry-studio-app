import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';

import type { PaintingBoardData } from '../../hooks/usePaintingBoard';
import { PaintingBoardOverview, paintingBoardStoppedTitleKey } from '../PaintingBoardOverview';

jest.mock('@cherrystudio/app-icons/icons/circle-alert', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/image', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/info', () => () => null);
jest.mock('@cherrystudio/ui/components', () => ({
  Image: () => null,
  ImageGenerationLoader: () => null,
  InfoPopover: ({ children }: { children: unknown }) => children,
}));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children: unknown }) => children,
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = () => {
    const gesture: Record<string, unknown> = {};
    for (const method of ['minDistance', 'numberOfTaps', 'onUpdate', 'onEnd']) {
      gesture[method] = () => gesture;
    }
    return gesture;
  };
  return {
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: chain },
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: () => null,
  Path: () => null,
}));
jest.mock('@/frontend/components/MessageDetail', () => ({ MessageDetailText: () => null }));
jest.mock('@/frontend/hooks/useThemeColor', () => ({
  useThemeColor: () => '#000000',
}));

function job(overrides: Partial<JobSnapshot>): JobSnapshot {
  return {
    attempt: 1,
    cancelRequested: false,
    cancelRequestedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    error: null,
    finishedAt: null,
    id: 'job-1',
    idempotencyKey: null,
    input: null,
    maxAttempts: 1,
    metadata: {},
    output: null,
    parentId: null,
    priority: 0,
    queue: 'painting',
    scheduledAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    status: 'failed',
    timeoutMs: null,
    type: 'painting.generate',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('PaintingBoardOverview failure summary', () => {
  it('uses the specific failure reason title key instead of generic failure when classified', () => {
    expect(
      paintingBoardStoppedTitleKey({
        kind: 'stopped',
        reason: 'failed',
        job: job({
          error: {
            code: 'JOB_HANDLER_THREW',
            message: 'Image response parse failed: response body is not valid JSON',
            retryable: false,
            params: {
              failure: {
                version: 1,
                reasonCode: 'parse',
                source: { layer: 'provider', code: 'invalid_response' },
              },
            },
          },
        }),
      }),
    ).toBe('chat.errorPart.reason.parse');
  });

  it('renders the classified failure reason on the overview card instead of generic failure', async () => {
    const failedJob = job({
      error: {
        code: 'JOB_HANDLER_THREW',
        message: 'Image response parse failed: response body is not valid JSON',
        retryable: false,
        params: {
          failure: {
            version: 1,
            reasonCode: 'parse',
            source: { layer: 'provider', code: 'invalid_response' },
          },
        },
      },
    });
    const painting = {
      boardId: 'board-1',
      brief: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      files: { input: [], output: [] },
      id: 'painting-1',
      modelId: 'aihubmix::gpt-image-2.6-sunburst',
      orderKey: '001',
      prompt: 'a fox',
      providerId: 'aihubmix',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const nodeId = 'painting:painting-1';
    const board: PaintingBoardData = {
      board: undefined,
      graph: {
        edges: [],
        nodes: [{ id: nodeId, kind: 'painting', paintingId: painting.id }],
        outputOwners: new Map(),
      },
      isLoading: false,
      loadError: null,
      nodes: new Map([
        [
          nodeId,
          {
            id: nodeId,
            kind: 'painting',
            paintingId: painting.id,
            images: [],
            painting,
            status: { kind: 'stopped', job: failedJob, reason: 'failed' },
          },
        ],
      ]),
      paintings: [painting],
      refetch: () => undefined,
    };

    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(
        <PaintingBoardOverview
          active
          board={board}
          modelName={() => 'GPT Image 2.6'}
          onClearSelection={() => undefined}
          onOpen={() => undefined}
          onSelect={() => undefined}
          selectedNodeId={null}
        />,
      );
    });

    const renderedText = renderer!.root
      .findAll((node) => typeof node.props.children === 'string')
      .map((node) => node.props.children);
    expect(renderedText).toContain('chat.errorPart.reason.parse');
    expect(renderedText).not.toContain('painting.status.failed');

    await act(async () => {
      renderer?.unmount();
    });
  });

  it('falls back to generic failure or interrupted when no specific failure reason exists', () => {
    expect(
      paintingBoardStoppedTitleKey({
        kind: 'stopped',
        reason: 'failed',
        job: job({
          error: {
            code: 'JOB_HANDLER_THREW',
            message: 'Opaque error',
            retryable: false,
          },
        }),
      }),
    ).toBe('painting.status.failed');

    expect(
      paintingBoardStoppedTitleKey({
        kind: 'stopped',
        reason: 'interrupted',
        job: job({ status: 'cancelled' }),
      }),
    ).toBe('painting.status.interrupted');
  });
});
