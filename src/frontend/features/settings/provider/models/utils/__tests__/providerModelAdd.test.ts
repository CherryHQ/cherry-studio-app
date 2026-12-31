import { ENDPOINT_TYPE, MODALITY } from '@cherrystudio/provider-registry';

import { createUniqueModelId, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { supportsChatImageInput } from '@/shared/utils/modelCapabilities';
import { isImageGenerationModel } from '@/shared/utils/modelPurpose';
import { resolvePaintingGenerationMode } from '@/shared/utils/paintingModelSupport';

import {
  buildProviderModelAddInput,
  changeProviderModelPrimaryType,
  createInitialProviderModelAddFormState,
  getDefaultProviderModelGroupName,
  getProviderChatEndpointTypes,
  getProviderModelAddCapabilities,
  getProviderModelAddEndpointOptions,
  getProviderModelPrimaryType,
  type ProviderModelAddFormState,
} from '../providerModelAdd';
import { buildModelEditSettingsPatch, createModelEditSettings } from '../providerModelEdit';

const openaiProvider = provider({
  id: 'openai',
  defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  endpointConfigs: {
    [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.example.com/v1' },
  },
});
const vertexEndpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
const vertexProvider = provider({
  id: 'vertexai',
  authType: 'iam-gcp',
  defaultChatEndpoint: vertexEndpoint,
  endpointConfigs: { [vertexEndpoint]: { adapterFamily: 'google-vertex' } },
});

function build(
  form: Partial<ProviderModelAddFormState> = {},
  baseline?: Model,
  currentProvider = openaiProvider,
  existingModels: Model[] = [],
) {
  return buildProviderModelAddInput({
    existingModels,
    formState: { ...createInitialProviderModelAddFormState(), modelId: 'custom-model', ...form },
    provider: currentProvider,
    baseline,
  });
}
function catalogModel(id: string, overrides: Partial<Model> = {}): Model {
  return { ...model(id), presetModelId: id, ...overrides };
}

describe('provider model add helpers', () => {
  test('treats generation as a primary output without turning on video recognition', () => {
    const initial = createInitialProviderModelAddFormState();
    const video = changeProviderModelPrimaryType(initial, 'videoGeneration', openaiProvider);
    const result = build({ ...video, modelId: 'grok-imagine-video', contextWindow: 'invalid' });
    expect(result.input).toMatchObject({
      capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION],
      outputModalities: [MODALITY.VIDEO],
    });
    expect(result.input).not.toHaveProperty('inputModalities');
    expect(result.input).not.toHaveProperty('contextWindow');
    expect(changeProviderModelPrimaryType(video, 'text', openaiProvider)).toEqual(initial);
    const baseline = catalogModel('grok-imagine-video', {
      capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION, MODEL_CAPABILITY.VIDEO_RECOGNITION],
      inputModalities: [MODALITY.TEXT, MODALITY.VIDEO],
      outputModalities: [MODALITY.VIDEO],
    });
    const flags = getProviderModelAddCapabilities(initial, baseline);
    expect(flags.video).toBe(true);
    expect(getProviderModelPrimaryType(flags, baseline)).toBe('videoGeneration');
    expect(build({}, baseline).input).not.toHaveProperty('capabilities');
    const text = changeProviderModelPrimaryType(initial, 'text', openaiProvider, baseline);
    expect(build({ ...text, modelId: baseline.modelId }, baseline).input).toMatchObject({
      capabilities: [MODEL_CAPABILITY.VIDEO_RECOGNITION],
      inputModalities: baseline.inputModalities,
      outputModalities: [MODALITY.TEXT],
    });
  });

  test('derives existing group defaults', () => {
    expect(getDefaultProviderModelGroupName('Qwen/Qwen3-32B')).toBe('qwen');
    expect(getDefaultProviderModelGroupName('gpt-3.5-turbo')).toBe('gpt-3.5');
    expect(getDefaultProviderModelGroupName('deepseek-r1', 'silicon')).toBe('deepseek');
  });

  test('starts with automatic routing and no capability overrides', () => {
    expect(createInitialProviderModelAddFormState()).toMatchObject({
      capabilities: {},
      endpointType: 'auto',
    });
    expect(build().input).toEqual({
      modelId: 'custom-model',
      providerId: 'openai',
      name: 'custom-model',
      group: 'custom-model',
    });
  });

  test.each([
    ['vertex', 'gemini-3-pro-image', [MODALITY.TEXT, MODALITY.IMAGE]],
    ['google-vertex', 'imagen-4.0-generate-001', [MODALITY.TEXT]],
    [
      'custom-account',
      'publishers/google/models/gemini-2.5-flash-image',
      [MODALITY.TEXT, MODALITY.IMAGE],
    ],
  ])(
    'adds a native image model under %s with a credential-derived address',
    (id, modelId, inputModalities) => {
      const endpoint = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
      const vertex = provider({
        id,
        authType: 'iam-gcp',
        defaultChatEndpoint: endpoint,
        endpointConfigs: { [endpoint]: { adapterFamily: 'google-vertex' } },
      });
      expect(getProviderModelAddEndpointOptions(vertex).map(({ id }) => id)).toContain(endpoint);
      const baseline = {
        ...model(modelId),
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        inputModalities,
        outputModalities: [MODALITY.IMAGE],
      };
      const result = build({ modelId, endpointType: endpoint }, baseline, vertex);
      expect(result.errors).toEqual({});
      expect(result.input).toMatchObject({
        providerId: id,
        modelId,
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: [endpoint],
        inputModalities,
        outputModalities: [MODALITY.IMAGE],
      });
      expect(
        build(
          {
            modelId,
            endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
          },
          baseline,
          vertex,
        ).errors.endpointType,
      ).toBe('modelPicker.unsupportedVertexImage');
    },
  );

  test.each(['gemini-3-pro-image', 'imagen-4.0-generate-001'])(
    'adds %s as a Vertex drawing model without a catalog entry',
    (modelId) => {
      const result = build({ modelId, capabilities: { drawing: true } }, undefined, vertexProvider);

      expect(result.errors).toEqual({});
      expect(result.input).toMatchObject({
        modelId,
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        outputModalities: [MODALITY.IMAGE],
      });
    },
  );

  test.each(['imagen-4.0-upscale-preview', 'publishers/other/models/foo'])(
    'rejects %s even when its catalog entry declares drawing support',
    (apiModelId) => {
      const modelId = 'gemini-3-pro-image';
      const baseline = catalogModel(modelId, {
        apiModelId,
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      });

      expect(build({ modelId }, baseline, vertexProvider)).toEqual({
        errors: { endpointType: 'modelPicker.unsupportedVertexImage' },
      });
    },
  );

  test('edits a Vertex drawing model using its saved ID and rejects an incompatible adapter', () => {
    const drawingModel = catalogModel('gemini-3-pro-image', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
    });
    const settings = createModelEditSettings(drawingModel);
    const incompatibleProvider = {
      ...vertexProvider,
      endpointConfigs: { [vertexEndpoint]: { adapterFamily: 'anthropic' } },
    };

    expect(buildModelEditSettingsPatch(drawingModel, vertexProvider, settings)).toEqual({
      patch: {},
    });
    expect(buildModelEditSettingsPatch(drawingModel, incompatibleProvider, settings)).toEqual({
      error: 'modelPicker.unsupportedVertexImage',
    });
  });

  test('preserves catalog name, group, hidden capabilities and routing by omission', () => {
    const baseline = catalogModel('custom-model', {
      name: 'Catalog name',
      group: 'Catalog group',
      capabilities: [
        MODEL_CAPABILITY.IMAGE_RECOGNITION,
        MODEL_CAPABILITY.REASONING,
        MODEL_CAPABILITY.FUNCTION_CALL,
      ],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_RESPONSES],
    });
    expect(build({}, baseline).input).toEqual({ modelId: 'custom-model', providerId: 'openai' });
  });

  test('submits group and capability overrides without freezing untouched catalog pricing', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.WEB_SEARCH, MODEL_CAPABILITY.AUDIO_RECOGNITION],
      pricing: { input: { perMillionTokens: 1 }, output: { perMillionTokens: 2 } },
    });
    const result = build(
      {
        group: ' My models ',
        supportsStreaming: false,
        capabilities: { reasoning: true, functionCall: true, video: true },
      },
      baseline,
    );
    expect(result.input).toMatchObject({
      group: 'My models',
      supportsStreaming: false,
      capabilities: expect.arrayContaining([
        MODEL_CAPABILITY.WEB_SEARCH,
        MODEL_CAPABILITY.AUDIO_RECOGNITION,
        MODEL_CAPABILITY.VIDEO_RECOGNITION,
        MODEL_CAPABILITY.REASONING,
        MODEL_CAPABILITY.FUNCTION_CALL,
      ]),
      inputModalities: [MODALITY.TEXT, MODALITY.AUDIO, MODALITY.VIDEO],
    });
    expect(result.input).not.toHaveProperty('pricing');
  });

  test('shows inherited chat image input and writes inputModalities without freezing capabilities', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    const settings = createModelEditSettings(baseline);
    expect(getProviderModelAddCapabilities(settings, baseline).vision).toBe(true);
    const disabledPatch = buildModelEditSettingsPatch(baseline, openaiProvider, {
      ...settings,
      capabilities: { vision: false },
    }).patch;
    expect(disabledPatch).toMatchObject({ inputModalities: [MODALITY.TEXT] });
    expect(disabledPatch).not.toHaveProperty('capabilities');
    expect(
      getProviderModelAddCapabilities(settings, { ...baseline, inputModalities: [MODALITY.TEXT] })
        .vision,
    ).toBe(false);
  });

  test('does not re-add image modality from stale IMAGE_RECOGNITION when toggling audio or clearing the last video modality', () => {
    const baseline = catalogModel('legacy-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
      inputModalities: [MODALITY.TEXT],
    });
    const settings = createModelEditSettings(baseline);
    expect(getProviderModelAddCapabilities(settings, baseline).vision).toBe(false);
    expect(
      buildModelEditSettingsPatch(baseline, openaiProvider, {
        ...settings,
        capabilities: { audio: true },
      }).patch,
    ).toMatchObject({
      inputModalities: [MODALITY.TEXT, MODALITY.AUDIO],
    });

    const videoOnly = catalogModel('legacy-video-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.VIDEO_RECOGNITION],
      inputModalities: [MODALITY.VIDEO],
      outputModalities: [MODALITY.TEXT],
    });
    const videoSettings = createModelEditSettings(videoOnly);
    expect(getProviderModelAddCapabilities(videoSettings, videoOnly).vision).toBe(false);
    const patch = buildModelEditSettingsPatch(videoOnly, openaiProvider, {
      ...videoSettings,
      capabilities: { video: false },
    }).patch;
    expect(patch?.inputModalities).toEqual([MODALITY.TEXT]);
    expect(supportsChatImageInput({ ...videoOnly, ...patch })).toBe(false);
  });

  test('keeps non-chat model image input editable in settings while excluding it from chat vision', () => {
    const baseline = catalogModel('gemini-embedding-2', {
      capabilities: [MODEL_CAPABILITY.EMBEDDING, MODEL_CAPABILITY.IMAGE_RECOGNITION],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.VECTOR],
    });
    const settings = createModelEditSettings(baseline);
    expect(supportsChatImageInput(baseline)).toBe(false);
    expect(getProviderModelAddCapabilities(settings, baseline).vision).toBe(true);

    const offPatch = buildModelEditSettingsPatch(baseline, openaiProvider, {
      ...settings,
      capabilities: { vision: false },
    }).patch;
    expect(offPatch).toMatchObject({
      capabilities: [MODEL_CAPABILITY.EMBEDDING],
      inputModalities: [MODALITY.TEXT],
    });
    const disabled: Model = {
      ...baseline,
      capabilities: offPatch?.capabilities ?? baseline.capabilities,
      inputModalities: offPatch?.inputModalities ?? baseline.inputModalities,
    };
    expect(
      getProviderModelAddCapabilities(createModelEditSettings(disabled), disabled).vision,
    ).toBe(false);
    expect(supportsChatImageInput(disabled)).toBe(false);

    const onPatch = buildModelEditSettingsPatch(disabled, openaiProvider, {
      ...createModelEditSettings(disabled),
      capabilities: { vision: true },
    }).patch;
    expect(onPatch).toMatchObject({
      capabilities: [MODEL_CAPABILITY.EMBEDDING, MODEL_CAPABILITY.IMAGE_RECOGNITION],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    const reenabled: Model = {
      ...disabled,
      capabilities: onPatch?.capabilities ?? disabled.capabilities,
      inputModalities: onPatch?.inputModalities ?? disabled.inputModalities,
    };
    expect(
      getProviderModelAddCapabilities(createModelEditSettings(reenabled), reenabled).vision,
    ).toBe(true);
    expect(supportsChatImageInput(reenabled)).toBe(false);
  });

  test('keeps image-only output models without IMAGE_GENERATION editable in settings while excluding them from chat vision', () => {
    const baseline = catalogModel('ernie-irag-edit', {
      capabilities: [],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.IMAGE],
    });
    const settings = createModelEditSettings(baseline);
    expect(supportsChatImageInput(baseline)).toBe(false);
    expect(getProviderModelAddCapabilities(settings, baseline).vision).toBe(true);

    const offPatch = buildModelEditSettingsPatch(baseline, openaiProvider, {
      ...settings,
      capabilities: { vision: false },
    }).patch;
    const disabled: Model = {
      ...baseline,
      capabilities: offPatch?.capabilities ?? baseline.capabilities,
      inputModalities: offPatch?.inputModalities ?? baseline.inputModalities,
    };
    expect(
      getProviderModelAddCapabilities(createModelEditSettings(disabled), disabled).vision,
    ).toBe(false);

    const onPatch = buildModelEditSettingsPatch(disabled, openaiProvider, {
      ...createModelEditSettings(disabled),
      capabilities: { vision: true },
    }).patch;
    const reenabled: Model = {
      ...disabled,
      capabilities: onPatch?.capabilities ?? disabled.capabilities,
      inputModalities: onPatch?.inputModalities ?? disabled.inputModalities,
    };
    expect(
      getProviderModelAddCapabilities(createModelEditSettings(reenabled), reenabled).vision,
    ).toBe(true);
    expect(supportsChatImageInput(reenabled)).toBe(false);
  });

  test('normalizes outputModalities to text when converting an embedding model to text after a drawing round-trip', () => {
    const baseline = catalogModel('gemini-embedding-2', {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.VECTOR, MODALITY.IMAGE],
    });
    const textForm = {
      ...createInitialProviderModelAddFormState(),
      modelId: 'gemini-embedding-2',
      capabilities: { drawing: false },
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    };
    const saved = build(textForm, baseline).input;
    expect(saved?.outputModalities).toEqual([MODALITY.TEXT]);
    expect(
      supportsChatImageInput({
        ...baseline,
        capabilities: saved?.capabilities ?? baseline.capabilities,
        inputModalities: saved?.inputModalities ?? baseline.inputModalities,
        outputModalities: saved?.outputModalities ?? baseline.outputModalities,
      }),
    ).toBe(true);
  });

  test('preserves chat image input across chat -> drawing -> text for modality-only models like qwen3-8-max', () => {
    const chatBaseline = catalogModel('qwen3-8-max', {
      capabilities: [MODEL_CAPABILITY.REASONING, MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE, MODALITY.VIDEO],
      outputModalities: [MODALITY.TEXT],
    });
    const toDrawing = buildModelEditSettingsPatch(chatBaseline, openaiProvider, {
      ...createModelEditSettings(chatBaseline),
      capabilities: { drawing: true },
    }).patch;
    const drawingBaseline: Model = {
      ...chatBaseline,
      capabilities: toDrawing?.capabilities ?? chatBaseline.capabilities,
      outputModalities: toDrawing?.outputModalities ?? chatBaseline.outputModalities,
    };
    expect(drawingBaseline.outputModalities).toEqual([MODALITY.TEXT, MODALITY.IMAGE]);

    const toTextSettings = {
      ...createModelEditSettings(drawingBaseline),
      capabilities: { drawing: false },
    };
    expect(getProviderModelAddCapabilities(toTextSettings, drawingBaseline).vision).toBe(true);
    const backToText = buildModelEditSettingsPatch(
      drawingBaseline,
      openaiProvider,
      toTextSettings,
    ).patch;
    expect(backToText).not.toHaveProperty('inputModalities');
    expect(
      supportsChatImageInput({
        ...drawingBaseline,
        capabilities: backToText?.capabilities ?? drawingBaseline.capabilities,
        inputModalities: backToText?.inputModalities ?? drawingBaseline.inputModalities,
        outputModalities: backToText?.outputModalities ?? drawingBaseline.outputModalities,
      }),
    ).toBe(true);

    const noInputModalitiesDrawing = catalogModel('unknown-drawing', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      inputModalities: undefined,
      outputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    expect(
      getProviderModelAddCapabilities(
        { ...createModelEditSettings(noInputModalitiesDrawing), capabilities: { drawing: false } },
        noInputModalitiesDrawing,
      ).vision,
    ).toBe(false);

    const desktopChatBaseline = catalogModel('desktop-custom-vision', {
      capabilities: [],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: undefined,
    });
    const desktopToDrawing = buildModelEditSettingsPatch(desktopChatBaseline, openaiProvider, {
      ...createModelEditSettings(desktopChatBaseline),
      capabilities: { drawing: true },
    }).patch;
    const desktopDrawingBaseline: Model = {
      ...desktopChatBaseline,
      capabilities: desktopToDrawing?.capabilities ?? desktopChatBaseline.capabilities,
      outputModalities: desktopToDrawing?.outputModalities ?? desktopChatBaseline.outputModalities,
    };
    expect(desktopDrawingBaseline.outputModalities).toEqual([MODALITY.IMAGE]);
    const desktopBackToText = buildModelEditSettingsPatch(desktopDrawingBaseline, openaiProvider, {
      ...createModelEditSettings(desktopDrawingBaseline),
      capabilities: { drawing: false },
    }).patch;
    expect(
      getProviderModelAddCapabilities(
        { ...createModelEditSettings(desktopDrawingBaseline), capabilities: { drawing: false } },
        desktopDrawingBaseline,
      ).vision,
    ).toBe(true);
    expect(desktopBackToText).not.toHaveProperty('inputModalities');
    expect(
      supportsChatImageInput({
        ...desktopDrawingBaseline,
        capabilities: desktopBackToText?.capabilities ?? desktopDrawingBaseline.capabilities,
        inputModalities:
          desktopBackToText?.inputModalities ?? desktopDrawingBaseline.inputModalities,
        outputModalities:
          desktopBackToText?.outputModalities ?? desktopDrawingBaseline.outputModalities,
      }),
    ).toBe(true);
  });

  test('keeps UI, saved state, and runtime aligned when switching a multimodal embedding model to text', () => {
    const baseline = catalogModel('jina-clip-v1', {
      capabilities: [MODEL_CAPABILITY.EMBEDDING],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.VECTOR],
    });
    const textForm = changeProviderModelPrimaryType(
      { ...createInitialProviderModelAddFormState(), modelId: 'jina-clip-v1' },
      'text',
      openaiProvider,
      baseline,
    );
    expect(getProviderModelAddCapabilities(textForm, baseline)).toMatchObject({
      embedding: false,
      vision: true,
    });
    const saved = build(textForm, baseline).input;
    expect(saved?.capabilities).not.toContain(MODEL_CAPABILITY.EMBEDDING);
    expect(saved?.outputModalities).toEqual([MODALITY.TEXT]);
    expect(
      supportsChatImageInput({
        ...baseline,
        capabilities: saved?.capabilities ?? baseline.capabilities,
        inputModalities: saved?.inputModalities ?? baseline.inputModalities,
        outputModalities: saved?.outputModalities ?? baseline.outputModalities,
      }),
    ).toBe(true);

    const savedWithoutVision = build(
      { ...textForm, capabilities: { ...textForm.capabilities, vision: false } },
      baseline,
    ).input;
    expect(savedWithoutVision).toMatchObject({
      inputModalities: [MODALITY.TEXT],
      outputModalities: [MODALITY.TEXT],
    });
    expect(
      supportsChatImageInput({
        ...baseline,
        capabilities: savedWithoutVision?.capabilities ?? baseline.capabilities,
        inputModalities: savedWithoutVision?.inputModalities ?? baseline.inputModalities,
        outputModalities: savedWithoutVision?.outputModalities ?? baseline.outputModalities,
      }),
    ).toBe(false);
  });

  test('keeps UI, saved state, and runtime aligned when switching an image model to text', () => {
    const baseline = catalogModel('MiniMax-H3-Image', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.IMAGE],
    });
    const drawingForm = {
      ...createInitialProviderModelAddFormState(),
      modelId: 'MiniMax-H3-Image',
    };
    expect(getProviderModelAddCapabilities(drawingForm, baseline)).toMatchObject({
      drawing: true,
      vision: true,
    });
    const textForm = {
      ...drawingForm,
      capabilities: { drawing: false },
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    };
    expect(getProviderModelAddCapabilities(textForm, baseline)).toMatchObject({
      drawing: false,
      vision: true,
    });
    const saved = build(textForm, baseline).input;
    expect(saved).not.toHaveProperty('inputModalities');
    expect(saved?.outputModalities).toEqual([MODALITY.TEXT]);
    expect(
      supportsChatImageInput({
        ...baseline,
        capabilities: saved?.capabilities ?? baseline.capabilities,
        inputModalities: saved?.inputModalities ?? baseline.inputModalities,
        outputModalities: saved?.outputModalities ?? baseline.outputModalities,
      }),
    ).toBe(true);

    const savedWithoutVision = build(
      { ...textForm, capabilities: { drawing: false, vision: false } },
      baseline,
    ).input;
    expect(savedWithoutVision?.inputModalities).toEqual([MODALITY.TEXT]);
    expect(
      supportsChatImageInput({
        ...baseline,
        capabilities: savedWithoutVision?.capabilities ?? baseline.capabilities,
        inputModalities: savedWithoutVision?.inputModalities ?? baseline.inputModalities,
        outputModalities: savedWithoutVision?.outputModalities ?? baseline.outputModalities,
      }),
    ).toBe(false);
  });

  test('adds vision without erasing reasoning, tools or other modalities', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.REASONING, MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT, MODALITY.AUDIO],
    });
    expect(build({ capabilities: { vision: true } }, baseline).input).toMatchObject({
      capabilities: [
        MODEL_CAPABILITY.REASONING,
        MODEL_CAPABILITY.FUNCTION_CALL,
        MODEL_CAPABILITY.IMAGE_RECOGNITION,
      ],
      inputModalities: [MODALITY.TEXT, MODALITY.AUDIO, MODALITY.IMAGE],
    });
  });

  test('can remove inherited vision without erasing tools', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    expect(build({ capabilities: { vision: false } }, baseline).input).toMatchObject({
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT],
    });
  });

  test('derives the drawing label from an explicit image endpoint', () => {
    expect(
      getProviderModelAddCapabilities({
        ...createInitialProviderModelAddFormState(),
        endpointType: ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
      }),
    ).toMatchObject({ drawing: true, vision: false });
  });

  test.each([ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION, ENDPOINT_TYPE.OPENAI_IMAGE_EDIT])(
    'saves %s as drawing without implying visual understanding or polluting inputModalities',
    (endpointType) => {
      const result = build({ endpointType });
      expect(result.errors).toEqual({});
      expect(result.input).toMatchObject({
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: [endpointType],
        outputModalities: [MODALITY.IMAGE],
      });
      expect(result.input).not.toHaveProperty('inputModalities');
      expect(result.input?.capabilities).not.toContain(MODEL_CAPABILITY.IMAGE_RECOGNITION);
      const savedModel: Model = {
        ...model('custom-model'),
        capabilities: result.input?.capabilities ?? [],
        endpointTypes: result.input?.endpointTypes,
        outputModalities: result.input?.outputModalities,
      };
      expect(isImageGenerationModel(savedModel)).toBe(true);
      if (endpointType === ENDPOINT_TYPE.OPENAI_IMAGE_EDIT) {
        expect(resolvePaintingGenerationMode(savedModel, true)).toBe('edit');
      }
      expect(supportsChatImageInput(savedModel)).toBe(false);
    },
  );

  test('adds both tags and uses the supported OpenAI image fallback', () => {
    expect(build({ capabilities: { vision: true, drawing: true } }).input).toMatchObject({
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.IMAGE],
    });
  });

  test('keeps a native Gemini drawing route automatic', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT],
      outputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    const result = build({ capabilities: { vision: true } }, baseline);
    expect(result.errors).toEqual({});
    expect(result.input).not.toHaveProperty('endpointTypes');
    expect(result.input?.capabilities).toEqual([
      MODEL_CAPABILITY.IMAGE_GENERATION,
      MODEL_CAPABILITY.IMAGE_RECOGNITION,
    ]);
    expect(result.input).not.toHaveProperty('outputModalities');
  });

  test('does not invent image support from a non-OpenAI text URL', () => {
    const anthropic = provider({
      id: 'anthropic',
      defaultChatEndpoint: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      endpointConfigs: {
        [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://anthropic.example.com' },
      },
    });
    expect(getProviderModelAddEndpointOptions(anthropic).map(({ id }) => id)).toEqual([
      ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
    ]);
    expect(
      build({ capabilities: { drawing: true } }, undefined, anthropic).errors.endpointType,
    ).toBe('settings.provider.models.addImageEndpointRequired');
  });

  test('does not allow a drawing tag to override an explicit incompatible protocol', () => {
    expect(
      build({
        capabilities: { drawing: true },
        endpointType: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
      }).errors.endpointType,
    ).toBe('settings.provider.models.addImageEndpointRequired');
  });

  test('cannot remove drawing while an inherited image endpoint still requires it', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
    });
    expect(build({ capabilities: { drawing: false } }, baseline).errors.endpointType).toBe(
      'settings.provider.models.addImageEndpointConflict',
    );
    const switched = build(
      { capabilities: { drawing: false }, endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS },
      baseline,
    );
    expect(switched.errors).toEqual({});
    expect(switched.input).toMatchObject({
      capabilities: [],
      outputModalities: [MODALITY.TEXT],
    });
  });

  test('keeps image-edit mode working via endpointType without forcing image inputModalities', () => {
    const baseline = catalogModel('custom-model', {
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT],
      inputModalities: [MODALITY.IMAGE],
    });
    const disabled = build({ capabilities: { vision: false } }, baseline).input;
    expect(disabled?.inputModalities).toEqual([MODALITY.TEXT]);
    expect(
      resolvePaintingGenerationMode(
        {
          ...baseline,
          capabilities: disabled?.capabilities ?? baseline.capabilities,
          inputModalities: disabled?.inputModalities ?? baseline.inputModalities,
        },
        true,
      ),
    ).toBe('edit');

    // Catalog models with declared generate modes (e.g. gpt-image-2) must still accept reference
    // images on OPENAI_IMAGE_EDIT even when inputModalities is ['text'].
    const generateModesBaseline = catalogModel('gpt-image-2', {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT],
      imageGeneration: { modes: { generate: {} } } as Model['imageGeneration'],
      inputModalities: [MODALITY.TEXT],
    });
    expect(resolvePaintingGenerationMode(generateModesBaseline, true)).toBe('generate');
    expect(supportsChatImageInput(generateModesBaseline)).toBe(false);
  });

  test('keeps a text-only model free of chat vision across text -> image-edit -> text', () => {
    const baseline = catalogModel('qwen3-235b-a22b', {
      capabilities: [MODEL_CAPABILITY.REASONING, MODEL_CAPABILITY.FUNCTION_CALL],
      inputModalities: [MODALITY.TEXT],
      outputModalities: [MODALITY.TEXT],
    });
    const toEdit = buildModelEditSettingsPatch(baseline, openaiProvider, {
      ...createModelEditSettings(baseline),
      endpointType: ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
    }).patch;
    expect(toEdit?.endpointTypes).toEqual([ENDPOINT_TYPE.OPENAI_IMAGE_EDIT]);
    expect(toEdit).not.toHaveProperty('inputModalities');
    const editingModel: Model = {
      ...baseline,
      capabilities: toEdit?.capabilities ?? baseline.capabilities,
      endpointTypes: toEdit?.endpointTypes ?? baseline.endpointTypes,
      outputModalities: toEdit?.outputModalities ?? baseline.outputModalities,
    };
    expect(resolvePaintingGenerationMode(editingModel, true)).toBe('edit');
    expect(supportsChatImageInput(editingModel)).toBe(false);

    const backToText = buildModelEditSettingsPatch(editingModel, openaiProvider, {
      ...createModelEditSettings(editingModel),
      capabilities: { drawing: false },
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    }).patch;
    const restoredModel: Model = {
      ...editingModel,
      capabilities: backToText?.capabilities ?? editingModel.capabilities,
      endpointTypes: backToText?.endpointTypes ?? editingModel.endpointTypes,
      inputModalities: backToText?.inputModalities ?? editingModel.inputModalities,
      outputModalities: backToText?.outputModalities ?? editingModel.outputModalities,
    };
    expect(restoredModel.inputModalities).toEqual([MODALITY.TEXT]);
    expect(supportsChatImageInput(restoredModel)).toBe(false);
  });

  test.each(['0', '-1', '1.5', '1e3', 'NaN', '9007199254740992'])(
    'rejects invalid numeric input %s without silently dropping it',
    (value) => {
      expect(build({ contextWindow: value }).errors.contextWindow).toBe(
        'settings.provider.models.addPositiveInteger',
      );
    },
  );

  test('validates positive limits and inherited context/output combinations', () => {
    expect(
      build({ contextWindow: '128000', maxInputTokens: '64000', maxOutputTokens: '8192' }).input,
    ).toMatchObject({
      contextWindow: 128000,
      maxInputTokens: 64000,
      maxOutputTokens: 8192,
    });
    const baseline = catalogModel('custom-model', { contextWindow: 16000, maxOutputTokens: 8000 });
    expect(build({ maxOutputTokens: '16000' }, baseline).errors.maxOutputTokens).toBe(
      'settings.provider.models.addOutputLimitError',
    );
    expect(build({ contextWindow: '8000' }, baseline).errors.maxOutputTokens).toBe(
      'settings.provider.models.addOutputLimitError',
    );
    expect(build({ maxInputTokens: '16001' }, baseline).errors.maxInputTokens).toBe(
      'settings.provider.models.addInputLimitError',
    );
  });

  test('omits inapplicable token limits for drawing', () => {
    const result = build({
      capabilities: { drawing: true },
      contextWindow: '1.5',
      maxOutputTokens: '0',
    });
    expect(result.errors).toEqual({});
    expect(result.input).not.toHaveProperty('contextWindow');
    expect(result.input).not.toHaveProperty('maxOutputTokens');
  });

  test('validates single token limits independently without synthetic app fallbacks', () => {
    expect(build({ contextWindow: '4096' }).errors).toEqual({});
    expect(build({ contextWindow: '8192' }).errors).toEqual({});
    expect(build({ maxOutputTokens: '128000' }).errors).toEqual({});
    expect(build({ contextWindow: '8192', maxOutputTokens: '8192' }).errors.maxOutputTokens).toBe(
      'settings.provider.models.addOutputLimitError',
    );
    const windowSizedBaseline = catalogModel('window-sized', {
      contextWindow: 1_048_576,
      maxOutputTokens: 1_048_576,
    });
    expect(build({ maxInputTokens: '500000' }, windowSizedBaseline).errors).toEqual({});
  });

  test('does not pollute inputModalities when the only configured drawing route is editing', () => {
    const editProvider = provider({
      id: 'openai',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT]: { baseUrl: 'https://images.example.com' },
      },
    });
    const result = build({ capabilities: { drawing: true } }, undefined, editProvider);
    expect(result.errors).toEqual({});
    expect(result.input).toMatchObject({
      endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT],
    });
    expect(result.input).not.toHaveProperty('inputModalities');
    expect(
      resolvePaintingGenerationMode(
        {
          ...model('custom-model'),
          capabilities: result.input?.capabilities ?? [],
          endpointTypes: result.input?.endpointTypes,
          outputModalities: result.input?.outputModalities,
        },
        true,
      ),
    ).toBe('edit');
  });

  test.each(['chat,image', 'chat，image', 'same,same', 'model,', 'chat\nimage'])(
    'rejects multiple IDs instead of splitting or partially creating %s',
    (modelId) => {
      expect(build({ modelId })).toEqual({
        errors: { modelId: 'settings.provider.models.addSingleModelOnly' },
      });
    },
  );

  test.each(['bad?x', 'bad#x'])('rejects reserved characters in %s', (modelId) => {
    expect(build({ modelId })).toEqual({
      errors: { modelId: 'settings.provider.models.addInvalidId' },
    });
  });

  test.each(['Qwen/Qwen3', 'qwen3:32b'])('accepts a single ID %s', (modelId) => {
    expect(build({ modelId: `  ${modelId}  ` }).input?.modelId).toBe(modelId);
  });

  test('requires a model ID and rejects an existing model', () => {
    expect(build({ modelId: '  ' }).errors.modelId).toBe(
      'settings.provider.models.addModelIdRequired',
    );
    expect(build({}, undefined, openaiProvider, [model('custom-model')])).toEqual({
      errors: { modelId: 'settings.provider.models.addDuplicate' },
    });
  });

  test('keeps the requested alias while inheriting its canonical catalog model', () => {
    expect(build({ modelId: 'provider-alias' }, catalogModel('canonical')).input).toEqual({
      modelId: 'provider-alias',
      providerId: 'openai',
    });
  });

  test('chat endpoint choices exclude image and unconfigured endpoints', () => {
    expect(
      getProviderChatEndpointTypes({
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
        endpointConfigs: {
          [ENDPOINT_TYPE.OPENAI_RESPONSES]: { baseUrl: 'https://responses.example.com' },
          [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: { baseUrl: 'https://anthropic.example.com' },
          [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: { baseUrl: '' },
          [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION]: { baseUrl: 'https://images.example.com' },
        },
      }),
    ).toEqual([ENDPOINT_TYPE.OPENAI_RESPONSES, ENDPOINT_TYPE.ANTHROPIC_MESSAGES]);
  });

  test('never offers embedding or rerank protocols', () => {
    const everyEndpoint = provider({
      id: 'gateway',
      endpointConfigs: {
        [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: 'https://api.example.com/v1' },
        [ENDPOINT_TYPE.OPENAI_EMBEDDINGS]: { baseUrl: 'https://api.example.com/v1' },
        [ENDPOINT_TYPE.JINA_RERANK]: { baseUrl: 'https://api.example.com/v1' },
      },
    });
    expect(getProviderModelAddEndpointOptions(everyEndpoint).map(({ id }) => id)).toEqual([
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    ]);
  });

  test('turns a catalog embedding model into a text model on the chat protocol', () => {
    const embedding = catalogModel('text-embedding-3-small', {
      capabilities: [MODEL_CAPABILITY.EMBEDDING],
      endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS],
    });
    const form = changeProviderModelPrimaryType(
      createInitialProviderModelAddFormState(),
      'text',
      openaiProvider,
      embedding,
    );
    expect(form).toMatchObject({
      capabilities: { embedding: false },
      endpointType: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
      primaryType: 'text',
    });
  });
});

function model(modelId: string, providerId = 'openai'): Model {
  return {
    capabilities: [],
    id: createUniqueModelId(providerId, modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    providerId,
    supportsStreaming: true,
  };
}

function provider(input: Partial<Provider> & { id: string }): Provider {
  return {
    apiFeatures: {
      arrayContent: true,
      serviceTier: true,
      streamOptions: true,
      verbosity: false,
      reportsActualCost: false,
    },
    apiKeys: [],
    authType: 'api-key',
    isEnabled: true,
    name: input.id,
    settings: {},
    ...input,
  };
}
