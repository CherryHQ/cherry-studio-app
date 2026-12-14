import type { ImageGenerationSupport } from '@cherrystudio/provider-registry';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ComposerSurface } from '@/frontend/components/Composer';
import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';
import { FileAttachmentError } from '@/shared/contracts/fileAttachment';
import type { Model } from '@/shared/data/types/model';

import {
  PaintingInput,
  PaintingWorkspaceInput,
  type PaintingPromptPreparation,
} from '../PaintingInput';
import { PaintingInputProvider, usePaintingInputSession } from '../PaintingInputProvider';
import { PaintingSettingsBottomSheet } from '../PaintingSettingsBottomSheet';

let mockSurfaceProps: ComponentProps<typeof ComposerSurface>;
let mockSession: ReturnType<typeof usePaintingInputSession>;
let mockComposerState: {
  attachments: ComposerAttachmentReady[];
  draft: string;
  isSubmitting?: boolean;
};
let mockModel: Model;
let mockSelectedModelId: string | null = 'provider::image';
const mockGenerate = jest.fn(async (_input: unknown) => undefined);
const mockReplaceComposerAttachment = jest.fn(() => true);
const mockPrepareAttachments = jest.fn(
  async ({ fileEntryIds }: { fileEntryIds: readonly string[] }) => fileEntryIds.map(mockFile),
);
const mockUseResolvedFile = jest.fn<
  { data: ReturnType<typeof mockFile> | null; isLoading: boolean },
  [id: string | undefined]
>();
function mockFile(id: string) {
  return {
    entry: { id, filename: `${id}.png`, size: 100, mediaType: 'image/png' },
    uri: `file:///${id}.png`,
  };
}
const image = (id: string) => ({ fileEntryId: id, mediaType: 'image/png', name: `${id}.png` });
const attachment = (id: string): ComposerAttachmentReady => ({
  ...image(id),
  id,
  kind: 'image',
  status: 'ready',
  uri: `file:///${id}.png`,
  size: 100,
});
const support: ImageGenerationSupport = {
  modes: { generate: { supports: {} }, edit: { supports: {}, maxInputImages: 1 } },
};

jest.mock('@cherrystudio/app-icons/icons/settings-2', () => () => null);
jest.mock('@react-native-masked-view/masked-view', () => () => null);

jest.mock('@cherrystudio/ui/components', () => {
  const children = ({ children }: { children?: ReactNode }) => children;
  return {
    AttachmentTray: jest.requireActual('@cherrystudio/ui/components').AttachmentTray,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    useParameterToolbar: jest.requireActual('@cherrystudio/ui/components').useParameterToolbar,
    Button: Object.assign(children, { Label: children }),
    Composer: {
      Action: children,
      ActionDot: (props: object) => jest.requireActual('react').createElement('ActionDot', props),
      EditorSecondary: children,
      EditorTrailing: children,
      HeaderAccessory: children,
      Send: () => null,
      Toolbar: children,
    },
    Image: () => null,
    useComposerExpansion: () => null,
  };
});
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@tanstack/react-query', () => ({ useQueries: () => [] }));
jest.mock('@/frontend/appShell/navigation', () => ({ useOpenProviderSetup: () => jest.fn() }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ prepareAttachments: mockPrepareAttachments }),
  queryKeys: { files: { uri: (id: string) => ['file-uri', id] } },
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [mockSelectedModelId] }));
jest.mock('@/frontend/components/ModelPicker', () => ({
  ModelPickerDrawer: (props: object) =>
    jest.requireActual('react').createElement('model-picker-drawer', props),
  ModelPickerIcon: () => null,
  useModelPickerData: () => ({
    getModelItem: (id: string | null) => (id ? { model: mockModel } : undefined),
    isLoading: false,
  }),
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  FileEntryPreview: () => null,
  useResolvedFile: (id: string | undefined) => mockUseResolvedFile(id),
}));
jest.mock('../PaintingSettingsBottomSheet', () => ({
  PaintingSettingsBottomSheet: (props: Record<string, unknown>) =>
    jest
      .requireActual('react')
      .createElement('settings-sheet', { ...props, testID: 'mock-settings-sheet' }),
}));
jest.mock('../PaintingRatioShortcuts', () => ({ PaintingRatioShortcuts: () => null }));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => 'black' }));
jest.mock('@/frontend/components/Composer', () => ({
  ComposerAttachmentStrip: (props: Record<string, unknown>) =>
    jest
      .requireActual('react')
      .createElement('attachment-strip', { ...props, testID: 'painting-input-attachments' }),
  ComposerField: () => null,
  ComposerEditor: (props: Record<string, unknown>) =>
    jest.requireActual('react').createElement('composer-editor', props, props.children),
  ComposerEditorAccessories: () => null,
  ComposerMenu: (props: Record<string, unknown>) =>
    jest.requireActual('react').createElement('default-composer-menu', props),
  ComposerModelPill: (props: Record<string, unknown>) =>
    jest.requireActual('react').createElement('model-pill', props),
  ComposerSurface: (props: ComponentProps<typeof ComposerSurface>) => {
    mockSurfaceProps = props;
    return props.children;
  },
  useComposerActions: () => ({
    clearAttachments: jest.fn(),
    getState: () => ({ isSubmitting: false, ...mockComposerState }),
    removeAttachment: jest.fn(),
    replaceAttachment: mockReplaceComposerAttachment,
  }),
  useComposerAttachments: () => mockComposerState.attachments,
  useComposerDraftSelector: (select: (draft: string) => unknown) => select(mockComposerState.draft),
  useComposerIsSubmitting: () => mockComposerState.isSubmitting ?? false,
  useComposerMeta: () => ({ inputRef: { current: null } }),
  useComposerPresentationActions: () => ({ runInputReplacement: (open: () => void) => open() }),
  useComposerPresentationState: () => ({ isEditing: false }),
  useComposerState: () => ({ isSubmitting: false, ...mockComposerState }),
}));

type HarnessProps = {
  attachmentsEnabled?: boolean;
  canSend?: boolean;
  menu?: ReactNode;
  modelSelection?: ComponentProps<typeof PaintingInput>['modelSelection'];
  outputs?: string[];
  status?: 'idle' | 'generating';
  showText?: boolean;
  preparePrompt?: PaintingPromptPreparation;
  onSubmissionSettled?: () => void;
  workspace?: boolean;
};
function Probe({
  attachmentsEnabled,
  canSend,
  menu,
  modelSelection,
  status = 'idle',
  showText,
  preparePrompt,
  onSubmissionSettled,
  workspace,
}: HarnessProps) {
  const session = usePaintingInputSession();
  useEffect(() => {
    mockSession = session;
  }, [session]);
  const props = {
    attachmentsEnabled,
    canSend,
    menu,
    modelSelection,
    onCancel: () => undefined,
    onGenerate: mockGenerate,
    preparePrompt,
    onSubmissionSettled,
    status,
  };
  if (showText) return null;
  return workspace ? (
    <PaintingWorkspaceInput {...props} onRatioChange={jest.fn()} />
  ) : (
    <PaintingInput {...props} />
  );
}
const initialOutputs = ['first'];
function Harness({ outputs = initialOutputs, ...props }: HarnessProps) {
  return (
    <PaintingInputProvider result={{ id: outputs.join(','), images: outputs.map(image) }}>
      <Probe {...props} />
    </PaintingInputProvider>
  );
}

describe('capability-aware painting input', () => {
  let renderer: ReactTestRenderer;
  const update = (props: HarnessProps = {}) => act(() => renderer.update(<Harness {...props} />));
  const referenceIds = () =>
    renderer.root
      .findAllByProps({ testID: 'painting-input-attachments' })
      .flatMap((strip) =>
        strip.props.attachments.map((item: { fileEntryId: string }) => item.fileEntryId),
      );
  const send = async (text = 'Make it blue') => {
    const attachments = mockComposerState.attachments;
    mockComposerState = { attachments: [], draft: '' };
    await act(async () => {
      await mockSurfaceProps.onSend({ attachments, text });
    });
  };
  beforeEach(() => {
    jest.clearAllMocks();
    mockSelectedModelId = 'provider::image';
    mockUseResolvedFile.mockReset().mockImplementation((id) => ({
      data: id ? mockFile(id) : null,
      isLoading: false,
    }));
    mockComposerState = { attachments: [], draft: 'Make it blue' };
    mockModel = {
      id: 'provider::image',
      providerId: 'provider',
      modelId: 'image',
      name: 'Image model',
      capabilities: ['image-generation'],
      isEnabled: true,
      isHidden: false,
      supportsStreaming: false,
      imageGeneration: support,
    };
    act(() => {
      renderer = create(<Harness />);
    });
  });
  afterEach(() => act(() => renderer.unmount()));

  it('keeps a compact settings action tappable at rest and leaves the plus menu for media', () => {
    mockComposerState = { attachments: [], draft: '' };
    mockModel = {
      ...mockModel,
      imageGeneration: {
        modes: {
          generate: {
            supports: { size: { type: 'enum', options: ['1536x1024'], default: '1536x1024' } },
          },
        },
      },
    };
    update({ workspace: true, outputs: [] });
    const menu = renderer.root.findByType('default-composer-menu' as never);
    expect(menu.props).toEqual({ media: 'images' });
    const editor = renderer.root.findByType('composer-editor' as never);
    expect(editor.props).toMatchObject({ active: false, restingTrailingActionCount: 2 });
    const settings = renderer.root.findByProps({ testID: 'painting-workspace-settings-button' });
    expect(settings.props.variant).toBe('icon');
    expect(settings.props.accessibilityLabel).toBe('painting.settings.open: 3:2');
    act(() => settings.props.onPress());
    expect(renderer.root.findByProps({ testID: 'mock-settings-sheet' })).toBeTruthy();
  });

  it('drops the settings summary before the model label as the expanded toolbar narrows', () => {
    mockModel = {
      ...mockModel,
      imageGeneration: {
        modes: {
          generate: {
            supports: { size: { type: 'enum', options: ['1536x1024'], default: '1536x1024' } },
          },
        },
      },
    };
    update({ workspace: true, outputs: [] });
    const measureLabel = (label: string, width: number) => {
      const measure = renderer.root
        .findAllByType(Text)
        .find((node) => node.props.children === label && typeof node.props.onLayout === 'function');
      act(() => measure?.props.onLayout({ nativeEvent: { layout: { width } } }));
    };
    const toolbar = renderer.root
      .findAllByType(View)
      .find(
        (node) =>
          node.props.onLayout && node.findAllByType('default-composer-menu' as never).length > 0,
      );
    const resize = (width: number) =>
      act(() => toolbar?.props.onLayout({ nativeEvent: { layout: { width } } }));
    const settings = () =>
      renderer.root.findByProps({ testID: 'painting-workspace-settings-button' });
    const model = () => renderer.root.findByType('model-pill' as never);

    measureLabel(mockModel.name, 136);
    measureLabel('3:2', 16);
    resize(350);
    expect(settings().props.variant).toBe('summary');
    resize(255);
    expect(settings().props.variant).toBe('icon');
    expect(model().props.hideLabel).toBe(false);
    resize(175);
    expect(model().props.hideLabel).toBe(true);
  });

  it('closes the chat model picker when the conversation disables model selection', () => {
    const onSelect = jest.fn();
    const selection = {
      modelId: mockModel.id,
      onSelect,
      providerSetupReturnTo: '/chat',
    };
    const model = () => renderer.root.findByType('model-pill' as never);
    const drawer = () => renderer.root.findByType('model-picker-drawer' as never);
    update({ modelSelection: selection });
    act(() => model().props.onPress());
    expect(drawer().props.open).toBe(true);

    update({ modelSelection: { ...selection, disabled: true } });
    expect(model().props.disabled).toBe(true);
    act(() => {
      model().props.onPress();
      drawer().props.onSelect({ modelId: 'provider::other' });
    });
    expect(drawer().props.open).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();

    update({ modelSelection: selection });
    expect(drawer().props.open).toBe(false);
    act(() => model().props.onPress());
    expect(drawer().props.open).toBe(true);
  });

  it('leaves workspace model label unset so ComposerModelPill uses its select-model fallback', () => {
    mockSelectedModelId = null;
    update({ workspace: true, outputs: [] });
    const model = renderer.root.findByType('model-pill' as never);
    expect(model.props.label).toBeUndefined();
  });

  it('releases the captured quote attempt when asynchronous attachment preparation rejects', async () => {
    const order: string[] = [];
    const preparePrompt = jest.fn((text: string) => {
      order.push('capture');
      return text;
    });
    const onSubmissionSettled = jest.fn(() => {
      order.push('release');
    });
    mockPrepareAttachments.mockImplementationOnce(async () => {
      order.push('prepare');
      throw new Error('attachment unavailable');
    });
    update({ preparePrompt, onSubmissionSettled });
    await expect(send()).rejects.toThrow('attachment unavailable');
    expect(order).toEqual(['capture', 'prepare', 'release']);
    expect(preparePrompt).toHaveBeenCalledTimes(1);
    expect(onSubmissionSettled).toHaveBeenCalledTimes(1);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('freezes image-local instructions before prompt validation and asynchronous preparation', async () => {
    const preparePrompt = jest.fn((text: string) => ({
      prompt: `Location instruction: ${text || 'soften the marked edge'}`,
      displayPrompt: 'Soften the marked edge',
    }));
    const preparation = deferred<ReturnType<typeof mockFile>[]>();
    mockPrepareAttachments.mockReturnValueOnce(preparation.promise);
    update({ preparePrompt });
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = mockSurfaceProps.onSend({ attachments: [], text: '' });
      await Promise.resolve();
    });
    preparePrompt.mockImplementation(() => ({
      prompt: 'new instructions',
      displayPrompt: 'New instructions',
    }));
    await act(async () => {
      preparation.resolve([mockFile('first')]);
      await pending;
    });
    expect(preparePrompt).toHaveBeenCalledTimes(1);
    expect(preparePrompt).toHaveBeenCalledWith('', [
      expect.objectContaining({ fileEntryId: 'first' }),
    ]);
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: 'Location instruction: soften the marked edge',
        displayPrompt: 'Soften the marked edge',
      }),
    );
  });

  it('hides the old reference immediately and submits the frozen image before adopting the next success', async () => {
    const preparation = deferred<ReturnType<typeof mockFile>[]>();
    mockPrepareAttachments.mockReturnValueOnce(preparation.promise);
    expect(referenceIds()).toEqual(['first']);
    let sending!: Promise<void>;
    mockComposerState = { attachments: [], draft: '', isSubmitting: true };
    act(() => {
      sending = mockSurfaceProps.onSend({ attachments: [], text: 'Make it blue' });
    });
    expect(referenceIds()).toEqual([]);
    expect(mockSurfaceProps.canSend).toBe(false);
    await act(async () => {
      preparation.resolve([mockFile('first')]);
      await sending;
    });
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'edit',
        attachments: [expect.objectContaining({ fileEntryId: 'first' })],
      }),
    );
    mockComposerState = { attachments: [], draft: '' };
    update({ status: 'generating' });
    expect(referenceIds()).toEqual([]);
    update({ outputs: ['second'] });
    expect(referenceIds()).toEqual(['second']);
  });

  it('preserves the previous reference after a rejected submission or a cancelled follow-up', async () => {
    mockPrepareAttachments.mockRejectedValueOnce(new Error('file unavailable'));
    await expect(send()).rejects.toThrow('file unavailable');
    expect(referenceIds()).toEqual(['first']);
    update({ status: 'generating' });
    update();
    expect(referenceIds()).toEqual(['first']);
  });

  it('requires a non-whitespace draft to send with no images', () => {
    mockModel = {
      ...mockModel,
      imageGeneration: { modes: { generate: { supports: {}, requirePrompt: true } } },
    };
    mockComposerState = { attachments: [], draft: '  ' };
    update({ outputs: [] });
    expect(mockSurfaceProps.canSend).toBe(false);

    mockComposerState.draft = 'Draw a dog';
    update({ outputs: [] });
    expect(mockSurfaceProps.canSend).toBe(true);

    mockComposerState.isSubmitting = true;
    update({ outputs: [] });
    expect(mockSurfaceProps.canSend).toBe(false);
  });

  it('keeps generate-only models usable without submitting the automatic candidate', async () => {
    mockModel = {
      ...mockModel,
      imageGeneration: { modes: { generate: { supports: {} } } },
      inputModalities: ['text'],
    };
    update();
    expect(referenceIds()).toEqual([]);
    expect(mockSurfaceProps.canSend).toBe(true);
    await send('Draw a dog');
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'generate', attachments: [], prompt: 'Draw a dog' }),
    );
  });

  it('pauses automatic references but lets explicit incompatibilities reach submit feedback', async () => {
    mockModel = { ...mockModel, imageGeneration: { modes: { generate: { supports: {} } } } };
    update();
    expect(mockSurfaceProps.canSend).toBe(true);
    mockModel = { ...mockModel, imageGeneration: support };
    update();
    expect(referenceIds()).toEqual(['first']);
    act(() => mockSession.reference.select(image('first')));
    mockModel = { ...mockModel, imageGeneration: { modes: { generate: { supports: {} } } } };
    update();
    expect(mockSurfaceProps.canSend).toBe(true);
    await expect(send()).rejects.toThrow('images-unsupported');
  });

  it('keeps Send available for an unavailable explicit reference and reports its attachment issue', async () => {
    mockUseResolvedFile.mockReturnValue({ data: null, isLoading: false });
    act(() => mockSession.reference.select(image('first')));

    expect(mockSurfaceProps.canSend).toBe(true);
    const failure = send();
    await expect(failure).rejects.toBeInstanceOf(FileAttachmentError);
    await expect(failure).rejects.toMatchObject({
      issue: { code: 'unavailable', fileEntryId: 'first' },
    });
    expect(mockPrepareAttachments).not.toHaveBeenCalled();
    expect(referenceIds()).toEqual(['first']);
  });

  it('gives manual images priority without exceeding a single-image model limit', async () => {
    mockComposerState = { draft: 'Make it blue', attachments: [attachment('manual')] };
    update();
    expect(referenceIds()).toEqual(['manual']);
    expect(mockSurfaceProps.canSend).toBe(true);
    await send();
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [expect.objectContaining({ fileEntryId: 'manual' })],
      }),
    );
  });

  it('allows new generation from multiple candidates without forcing a selection', () => {
    mockComposerState = { attachments: [], draft: '' };
    update({ outputs: ['first', 'second'] });
    mockComposerState = { attachments: [], draft: 'Draw another image' };
    update({ outputs: ['first', 'second'] });
    expect(referenceIds()).toEqual([]);
    expect(mockSurfaceProps.canSend).toBe(true);
  });

  it('permits a promptless image operation and blocks an edit-only operation without an image', async () => {
    mockModel = {
      ...mockModel,
      imageGeneration: { modes: { edit: { supports: {}, requirePrompt: false } } },
    };
    mockComposerState = { draft: '', attachments: [] };
    update();
    expect(mockSurfaceProps.canSend).toBe(true);
    await send('');
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'edit', prompt: '' }),
    );
    act(() => mockSession.reference.clear());
    expect(mockSurfaceProps.canSend).toBe(false);
  });

  it('keeps parameter drafts across text controls while leaving submit available', () => {
    mockModel = {
      ...mockModel,
      imageGeneration: {
        modes: { edit: { supports: { numImages: { type: 'range', min: 1, max: 4 } } } },
      },
    };
    update();
    const key = JSON.stringify([mockModel.id, 'edit']);
    act(() =>
      mockSession.setParameterDraft(key, { modelId: mockModel.id, values: { numImages: 20 } }),
    );
    expect(mockSurfaceProps.canSend).toBe(true);
    update({ showText: true });
    update();
    expect(mockSession.parameterDrafts[key].values).toEqual({ numImages: 20 });
    expect(mockSurfaceProps.canSend).toBe(true);
  });

  it('marks chat settings while the image count is out of range', () => {
    mockModel = {
      ...mockModel,
      imageGeneration: {
        modes: { edit: { supports: { numImages: { type: 'range', min: 1, max: 4 } } } },
      },
    };
    update();
    const key = JSON.stringify([mockModel.id, 'edit']);
    const hasInvalidDot = () =>
      renderer.root
        .findByProps({ testID: 'painting-input-settings-button' })
        .findAllByProps({ testID: 'painting-input-settings-invalid' }).length > 0;

    act(() =>
      mockSession.setParameterDraft(key, { modelId: mockModel.id, values: { numImages: 20 } }),
    );
    expect(hasInvalidDot()).toBe(true);

    act(() =>
      mockSession.setParameterDraft(key, { modelId: mockModel.id, values: { numImages: 4 } }),
    );
    expect(hasInvalidDot()).toBe(false);
  });

  it('preserves synchronous settings updates and submits the complete custom size', async () => {
    mockModel = {
      ...mockModel,
      id: 'provider::custom-size',
      imageGeneration: {
        modes: {
          edit: {
            supports: {
              size: { type: 'enum', options: ['auto'], default: 'auto' },
              customSize: { type: 'size', minSide: 512, maxSide: 2048 },
            },
          },
        },
      },
    };
    update();
    act(() =>
      renderer.root.findByProps({ testID: 'painting-input-settings-button' }).props.onPress(),
    );
    const { onValueChange } = renderer.root.findByType(PaintingSettingsBottomSheet).props;
    act(() => {
      onValueChange('size', 'custom');
      onValueChange('customSize_width', '1200');
      onValueChange('customSize_height', '900');
    });

    const key = JSON.stringify([mockModel.id, 'edit']);
    expect(mockSession.parameterDrafts[key].values).toEqual({
      size: 'custom',
      customSize_width: '1200',
      customSize_height: '900',
    });
    await send();
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ paramValues: { size: '1200x900' } }),
    );
  });

  it('restores a visited mode default after editing the other mode', () => {
    mockModel = {
      ...mockModel,
      id: 'provider::parameters',
      imageGeneration: {
        modes: {
          generate: { supports: { numImages: { type: 'range', min: 1, max: 4, default: 1 } } },
          edit: { supports: { numImages: { type: 'range', min: 1, max: 4, default: 2 } } },
        },
      },
    };
    update();
    const editKey = JSON.stringify([mockModel.id, 'edit']);
    const generateKey = JSON.stringify([mockModel.id, 'generate']);
    expect(mockSession.parameterDrafts[editKey].values).toEqual({ numImages: 2 });
    act(() => mockSession.reference.clear());
    act(() =>
      mockSession.setParameterDraft(generateKey, {
        modelId: mockModel.id,
        values: { numImages: 3 },
      }),
    );
    act(() => mockSession.reference.select(image('first')));
    expect(mockSession.parameterDrafts[editKey].values).toEqual({ numImages: 2 });
    expect(mockSession.lastParameterDraft?.values).toEqual({ numImages: 2 });
  });

  it('updates focus reference or delegates composer replacement when onAttachmentReplace runs', () => {
    const focusStrip = renderer.root.findByProps({ testID: 'painting-input-attachments' });
    act(() => {
      expect(
        focusStrip.props.onAttachmentReplace(
          'reference:first',
          'first',
          attachment('cropped-first'),
        ),
      ).toBe(true);
    });
    expect(referenceIds()).toEqual(['cropped-first']);
    expect(mockReplaceComposerAttachment).not.toHaveBeenCalled();

    mockComposerState = { draft: 'Make it blue', attachments: [attachment('manual')] };
    update();
    const manualStrip = renderer.root.findByProps({ testID: 'painting-input-attachments' });
    act(() => {
      manualStrip.props.onAttachmentReplace('manual', 'manual', attachment('cropped-manual'));
    });
    expect(mockReplaceComposerAttachment).toHaveBeenCalledWith(
      'manual',
      'manual',
      expect.objectContaining({ fileEntryId: 'cropped-manual' }),
    );
  });

  it('keeps a caller menu while hiding the default menu when attachments are disabled', () => {
    const customMenu = jest.requireActual('react').createElement('custom-menu', {
      testID: 'caller-menu',
    });
    update({ attachmentsEnabled: false, menu: customMenu });
    expect(renderer.root.findAllByProps({ testID: 'caller-menu' })).toHaveLength(1);
    expect(renderer.root.findAllByType('default-composer-menu' as never)).toHaveLength(0);

    update({ attachmentsEnabled: false, menu: undefined });
    expect(renderer.root.findAllByProps({ testID: 'caller-menu' })).toHaveLength(0);
    expect(renderer.root.findAllByType('default-composer-menu' as never)).toHaveLength(0);
  });

  it('supports explicit upscale mode without a prompt, resets after submit, and falls back across models', async () => {
    mockModel = {
      ...mockModel,
      id: 'provider::upscale',
      imageGeneration: {
        modes: {
          generate: { supports: { aspectRatio: { type: 'enum', options: ['1:1'] } } },
          edit: {
            supports: { aspectRatio: { type: 'enum', options: ['1:1'] } },
            maxInputImages: 1,
          },
          upscale: {
            supports: { imageResolution: { type: 'enum', options: ['2K', '4K'], default: '2K' } },
            maxInputImages: 1,
            requirePrompt: false,
          },
        },
      },
    };
    mockComposerState = { draft: '', attachments: [attachment('source-1')] };
    update();

    act(() =>
      renderer.root.findByProps({ testID: 'painting-input-settings-button' }).props.onPress(),
    );
    const sheet = renderer.root.findByProps({ testID: 'mock-settings-sheet' });
    expect(sheet.props.modeSwitch.value).toBe('default');

    act(() => sheet.props.modeSwitch.onChange('upscale'));
    expect(mockSession.explicitMode).toBe('upscale');
    expect(
      renderer.root.findAllByProps({ testID: 'painting-input-settings-active' }).length,
    ).toBeGreaterThan(0);
    expect(
      renderer.root.findByProps({ testID: 'painting-input-settings-button' }).props
        .accessibilityLabel,
    ).toContain('painting.mode.upscale');
    expect(mockSurfaceProps.canSend).toBe(true);

    await send('');
    expect(mockGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'upscale',
        paramValues: { imageResolution: '2K' },
        prompt: '',
      }),
    );
    expect(mockSession.explicitMode).toBeUndefined();

    // Switching back to a model without upscale falls back cleanly to default mode.
    act(() => mockSession.setExplicitMode('upscale'));
    expect(mockSession.explicitMode).toBe('upscale');
    mockModel = { ...mockModel, id: 'provider::plain', imageGeneration: support };
    update();
    expect(renderer.root.findAllByProps({ testID: 'painting-input-settings-active' })).toHaveLength(
      0,
    );
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
