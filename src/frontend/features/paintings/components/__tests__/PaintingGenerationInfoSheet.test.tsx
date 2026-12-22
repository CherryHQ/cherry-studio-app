import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Painting } from '@/shared/data/types/painting';

import { PaintingGenerationInfoSheet } from '../PaintingGenerationInfoSheet';

const mockSetStringAsync = jest.fn<Promise<boolean>, [string]>();
const mockToastShow = jest.fn();
const mockHapticsSuccess = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: 'en-US' }, t: (key: string) => key }),
}));
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ScrollView: (props: object) => createElement('ScrollView', props),
    Text: (props: object) => createElement('Text', props),
    View: (props: object) => createElement('View', props),
  };
});
jest.mock('expo-clipboard', () => ({
  setStringAsync: (value: string) => mockSetStringAsync(value),
}));
jest.mock('@cherrystudio/app-icons/icons/check', () => () => 'CheckIcon');
jest.mock('@cherrystudio/app-icons/icons/copy', () => () => 'CopyIcon');
jest.mock('@cherrystudio/ui/haptics', () => ({
  haptics: { success: () => mockHapticsSuccess() },
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = Object.assign((props: object) => createElement('Button', props), {
    Label: (props: object) => createElement('ButtonLabel', props),
  });
  const Section = Object.assign((props: object) => createElement('Section', props), {
    Item: (props: object) => createElement('SectionItem', props),
  });
  return {
    MediaDetails: jest.requireActual('@cherrystudio/ui/components').MediaDetails,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({ children, footer, ...props }: { children?: unknown; footer?: unknown }) =>
      createElement('BottomSheet', { ...props, hasFooter: footer !== undefined }, children, footer),
    Button,
    Section,
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});
jest.mock('@/frontend/components/PaintingInput', () => ({
  formatImageParamDisplay: (_t: unknown, key: string, value: unknown) => ({
    label: key,
    value: String(value),
  }),
}));

function makePainting(overrides: Partial<Painting> = {}): Painting {
  return {
    annotations: null,
    boardId: 'board-1',
    brief: 'A minimal pastel chibi character looking slightly upward',
    canvasW: null,
    canvasX: null,
    canvasY: null,
    createdAt: '2026-12-11T02:11:00.000Z',
    files: { input: [], output: ['file-1'], slots: {} },
    groupId: null,
    id: 'painting-1',
    kind: 'image',
    mode: 'generate',
    modelId: 'google::gemini-2.5-flash-image',
    orderKey: 'a0',
    params: { aspectRatio: '3:4' },
    prompt: 'Raw expanded prompt',
    providerId: 'google',
    status: 'succeeded',
    updatedAt: '2026-12-11T02:11:00.000Z',
    ...overrides,
  };
}

describe('PaintingGenerationInfoSheet', () => {
  let renderer: ReactTestRenderer;

  beforeEach(() => {
    jest.useFakeTimers();
    mockSetStringAsync.mockReset().mockResolvedValue(true);
    mockToastShow.mockReset();
    mockHapticsSuccess.mockReset();
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('uses a resizable medium/large BottomSheet with selectable full prompt and sticky actions', () => {
    const onUsePrompt = jest.fn();
    const onRemix = jest.fn();
    const painting = makePainting();

    act(() => {
      renderer = create(
        <PaintingGenerationInfoSheet
          modelName="Gemini 2.5 Flash Image"
          onDismiss={jest.fn()}
          onRemix={onRemix}
          onUsePrompt={onUsePrompt}
          painting={painting}
        />,
      );
    });

    const sheet = renderer.root.findByType('BottomSheet' as never);
    expect(sheet.props.sizes).toEqual(['medium', 'large']);
    expect(sheet.props.hasFooter).toBe(true);

    const promptText = renderer.root.findByProps({ testID: 'painting-info-prompt-text' });
    expect(promptText.props.selectable).toBe(true);
    expect(promptText.props.children).toBe(painting.brief);

    const usePromptButton = renderer.root.findByProps({ testID: 'painting-info-use-prompt' });
    const remixButton = renderer.root.findByProps({ testID: 'painting-info-remix' });

    act(() => {
      usePromptButton.props.onPress();
      remixButton.props.onPress();
    });

    expect(onUsePrompt).toHaveBeenCalledWith(painting.brief);
    expect(onRemix).toHaveBeenCalledTimes(1);
  });

  it('copies the full prompt with in-place confirmation and resets after timeout', async () => {
    const painting = makePainting();

    act(() => {
      renderer = create(
        <PaintingGenerationInfoSheet
          modelName="Gemini 2.5 Flash Image"
          onDismiss={jest.fn()}
          painting={painting}
        />,
      );
    });

    const copyButton = renderer.root.findByProps({ testID: 'painting-info-copy-prompt' });
    expect(copyButton.props.haptic).toBe(false);

    await act(async () => {
      await copyButton.props.onPress();
    });

    expect(mockSetStringAsync).toHaveBeenCalledWith(painting.brief);
    expect(mockHapticsSuccess).toHaveBeenCalledTimes(1);
    expect(mockToastShow).not.toHaveBeenCalled();

    const copiedLabel = renderer.root
      .findByProps({ testID: 'painting-info-copy-prompt' })
      .findByType('ButtonLabel' as never);
    expect(copiedLabel.props.children).toBe('painting.focus.info.copied');

    act(() => {
      jest.advanceTimersByTime(1500);
    });

    const resetLabel = renderer.root
      .findByProps({ testID: 'painting-info-copy-prompt' })
      .findByType('ButtonLabel' as never);
    expect(resetLabel.props.children).toBe('common.copy');
  });

  it('shows a danger toast and skips success feedback when clipboard write fails', async () => {
    mockSetStringAsync.mockResolvedValueOnce(false);

    act(() => {
      renderer = create(
        <PaintingGenerationInfoSheet
          modelName="Gemini 2.5 Flash Image"
          onDismiss={jest.fn()}
          painting={makePainting()}
        />,
      );
    });

    const copyButton = renderer.root.findByProps({ testID: 'painting-info-copy-prompt' });
    await act(async () => {
      await copyButton.props.onPress();
    });

    expect(mockHapticsSuccess).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'painting.focus.info.copyFailed',
      variant: 'danger',
    });
  });

  it('omits prompt reading block and use-prompt action when prompt text is empty', () => {
    const onUsePrompt = jest.fn();

    act(() => {
      renderer = create(
        <PaintingGenerationInfoSheet
          modelName="Gemini 2.5 Flash Image"
          onDismiss={jest.fn()}
          onUsePrompt={onUsePrompt}
          painting={makePainting({ brief: null, prompt: '   ' })}
        />,
      );
    });

    expect(renderer.root.findAllByProps({ testID: 'painting-info-prompt-text' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'painting-info-copy-prompt' })).toHaveLength(0);
    const sheet = renderer.root.findByType('BottomSheet' as never);
    expect(sheet.props.hasFooter).toBe(false);
  });
});
