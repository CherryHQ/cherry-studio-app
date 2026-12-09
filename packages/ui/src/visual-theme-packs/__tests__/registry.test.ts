import { createElement, Fragment } from 'react';
import { AppState, Platform, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { clearShaderCacheForTests, getCompiledShader } from '../engine/shader-cache';
import { useShaderClock } from '../engine/use-shader-clock';
import { kineticStardustVisualThemePack } from '../packs/kinetic-stardust/kinetic-stardust-pack';
import {
  KINETIC_STARDUST_APPROVAL_SKSL,
  KINETIC_STARDUST_COMPOSER_SKSL,
  KINETIC_STARDUST_VOICE_SKSL,
} from '../packs/kinetic-stardust/shaders';
import { liquidMercuryVisualThemePack } from '../packs/liquid-mercury/liquid-mercury-pack';
import {
  LIQUID_MERCURY_APPROVAL_SKSL,
  LIQUID_MERCURY_COMPOSER_SKSL,
  LIQUID_MERCURY_VOICE_SKSL,
} from '../packs/liquid-mercury/shaders';
import { livingLightVisualThemePack } from '../packs/living-light/living-light-pack';
import {
  LIVING_LIGHT_APPROVAL_SKSL,
  LIVING_LIGHT_COMPOSER_SKSL,
  LIVING_LIGHT_VOICE_SKSL,
} from '../packs/living-light/shaders';
import {
  SOLAR_AMBER_APPROVAL_SKSL,
  SOLAR_AMBER_COMPOSER_SKSL,
  SOLAR_AMBER_VOICE_SKSL,
} from '../packs/solar-amber/shaders';
import { solarAmberVisualThemePack } from '../packs/solar-amber/solar-amber-pack';
import {
  BUILTIN_VISUAL_THEME_IDS,
  isVisualThemePackReady,
  prewarmVisualThemePack,
  resolveVisualThemePack,
  usePreparedVisualThemePack,
} from '../registry';

const mockMakeEffect = jest.fn((source: string) => ({ source }));
const mockMakeOffscreen = jest.fn(() => ({ dispose: jest.fn() }));
const mockSetActive = jest.fn();
const mockSharedSet = jest.fn();
let mockFrameTime = 0;
let capturedFrameCb: ((info: { timeSincePreviousFrame: number | null }) => void) | undefined;

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { View },
    cancelAnimation: jest.fn(),
    Easing: { bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedReaction: (
      prepare: () => unknown,
      react: (next: unknown, prev: unknown) => void,
    ) => {
      const prevRef = useRef<unknown>(undefined);
      const next = prepare();
      useEffect(() => {
        if (next !== prevRef.current) {
          const prev = prevRef.current;
          prevRef.current = next;
          react(next, prev);
        }
      });
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useDerivedValue: (fn: () => unknown) => ({ get: fn }),
    useFrameCallback: (cb: (info: { timeSincePreviousFrame: number | null }) => void) => {
      capturedFrameCb = cb;
      return { setActive: mockSetActive };
    },
    useSharedValue: <T>(initial: T) => {
      const ref = useRef<T | null>(null);
      if (ref.current === null) ref.current = initial;
      return {
        get: () =>
          typeof initial === 'number' && initial === 0 && mockFrameTime !== 0
            ? mockFrameTime
            : (ref.current as T),
        set: (next: T) => {
          ref.current = next;
          mockSharedSet(next);
        },
      };
    },
    withRepeat: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Group: 'Group',
  Shader: 'Shader',
  Skia: {
    RuntimeEffect: {
      Make: (source: string) => mockMakeEffect(source),
    },
    Surface: {
      MakeOffscreen: () => mockMakeOffscreen(),
    },
  },
}));

function makeShared<T>(initial: T) {
  let current = initial;
  return {
    get: () => current,
    set: (next: T) => {
      current = next;
    },
  } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  clearShaderCacheForTests();
  mockFrameTime = 0;
  (AppState as { currentState: string }).currentState = 'active';
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('resolves null for default and unknown theme ids and returns all registered GPU packs cleanly', () => {
  expect(BUILTIN_VISUAL_THEME_IDS).toEqual([
    'default',
    'living-light',
    'liquid-mercury',
    'kinetic-stardust',
    'solar-amber',
  ]);
  expect(resolveVisualThemePack('default')).toBeNull();
  expect(resolveVisualThemePack('unknown-pack')).toBeNull();

  const expectedPacks = [
    ['living-light', livingLightVisualThemePack],
    ['liquid-mercury', liquidMercuryVisualThemePack],
    ['kinetic-stardust', kineticStardustVisualThemePack],
    ['solar-amber', solarAmberVisualThemePack],
  ] as const;

  for (const [id, expectedPack] of expectedPacks) {
    const resolved = resolveVisualThemePack(id);
    expect(resolved).toBe(expectedPack);
    expect(resolved?.surfaces.composer).toBeDefined();
    expect(resolved?.surfaces.voice).toBeDefined();
    expect(resolved?.surfaces.approval).toBeDefined();
    expect(resolved?.surfaces.thinking).toBeDefined();
  }
});

test('caches compiled shaders and handles RuntimeEffect compilation errors gracefully', () => {
  const first = getCompiledShader('test-ok', 'half4 main(float2 p) { return half4(1.0); }');
  const second = getCompiledShader('test-ok', 'half4 main(float2 p) { return half4(1.0); }');
  expect(first).toBe(second);
  expect(mockMakeEffect).toHaveBeenCalledTimes(1);

  mockMakeEffect.mockImplementationOnce(() => {
    throw new Error('compile error');
  });
  expect(getCompiledShader('test-bad', 'invalid')).toBeNull();
});

test('prewarms 3 SkSL shaders per non-default GPU pack lazily without leaking offscreen surfaces', () => {
  prewarmVisualThemePack('default');
  jest.runAllTimers();
  expect(mockMakeEffect).not.toHaveBeenCalled();

  for (const [index, id] of (
    ['living-light', 'liquid-mercury', 'kinetic-stardust', 'solar-amber'] as const
  ).entries()) {
    expect(isVisualThemePackReady(id)).toBe(false);
    prewarmVisualThemePack(id);
    jest.runAllTimers();
    expect(isVisualThemePackReady(id)).toBe(true);
    expect(mockMakeEffect).toHaveBeenCalledTimes((index + 1) * 3);
  }
  expect(mockMakeOffscreen).not.toHaveBeenCalled();
});

test('all 12 SkSL shaders declare every referenced uniform and avoid pow()/inverted smoothstep()', () => {
  const shaders = [
    LIVING_LIGHT_COMPOSER_SKSL,
    LIVING_LIGHT_VOICE_SKSL,
    LIVING_LIGHT_APPROVAL_SKSL,
    LIQUID_MERCURY_COMPOSER_SKSL,
    LIQUID_MERCURY_VOICE_SKSL,
    LIQUID_MERCURY_APPROVAL_SKSL,
    KINETIC_STARDUST_COMPOSER_SKSL,
    KINETIC_STARDUST_VOICE_SKSL,
    KINETIC_STARDUST_APPROVAL_SKSL,
    SOLAR_AMBER_COMPOSER_SKSL,
    SOLAR_AMBER_VOICE_SKSL,
    SOLAR_AMBER_APPROVAL_SKSL,
  ];
  for (const sksl of shaders) {
    const declaredUniforms = new Set(
      [...sksl.matchAll(/\buniform\s+\w+\s+(u[A-Z]\w*)\s*;/g)].map((match) => match[1]),
    );
    for (const refMatch of sksl.matchAll(/\b(u[A-Z]\w*)\b/g)) {
      expect(declaredUniforms.has(refMatch[1])).toBe(true);
    }
    expect(sksl).not.toMatch(/\bpow\s*\(/);
    const smoothstepMatches = sksl.matchAll(
      /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g,
    );
    for (const match of smoothstepMatches) {
      expect(Number(match[1])).toBeLessThanOrEqual(Number(match[2]));
    }
  }
});

test('living-light shaders read live onSize/shared values and ThinkingDecoration uses non-Skia Reanimated orb', () => {
  const ComposerDecoration = livingLightVisualThemePack.surfaces.composer!;
  const VoiceRenderer = livingLightVisualThemePack.surfaces.voice!;
  const ApprovalDecoration = livingLightVisualThemePack.surfaces.approval!;
  const ThinkingDecoration = livingLightVisualThemePack.surfaces.thinking!;

  const activeProgress = makeShared(0);
  const expansionProgress = makeShared(0);
  const audioLevel = makeShared(0.1);
  const audioPeak = makeShared(0.2);
  const phaseCode = makeShared(1);
  const presence = makeShared(0.5);
  const voiceTime = makeShared(0.25);

  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      createElement(
        Fragment,
        null,
        createElement(ComposerDecoration, {
          activeProgress,
          colorScheme: 'dark',
          cornerRadius: 26,
          expansionProgress,
          paused: false,
          reducedMotion: false,
          streaming: false,
        }),
        createElement(VoiceRenderer, {
          audioLevel,
          audioPeak,
          colorScheme: 'light',
          height: 52,
          paused: false,
          phase: 'listening',
          phaseCode,
          placement: 'stage',
          presence,
          rawLevel: audioLevel,
          reducedMotion: false,
          time: voiceTime,
          tokens: {},
          width: 300,
        }),
        createElement(ApprovalDecoration, {
          attentionVariant: 'approval',
          colorScheme: 'light',
          isSubmitting: false,
          paused: false,
          reducedMotion: false,
          topCornerRadius: 32,
        }),
        createElement(ThinkingDecoration, {
          colorScheme: 'dark',
          mode: 'pending',
          paused: false,
          reducedMotion: false,
        }),
      ),
    );
  });

  // Drive UI-thread Skia Canvas.onSize (half-res 0.5x canvas -> 2x logical uResolution).
  const setCanvasSize = (testID: string, width: number, height: number) => {
    const view = renderer!.root.findByProps({ testID });
    expect(view.props.onLayout).toBeUndefined();
    const canvas = view.findByType('Canvas' as never);
    canvas.props.onSize.set({ height: height * 0.5, width: width * 0.5 });
  };
  setCanvasSize('living-light-composer-shader', 320, 64);
  setCanvasSize('living-light-voice-stage-shader', 300, 52);
  setCanvasSize('living-light-approval-shader', 340, 260);

  const shaders = renderer!.root.findAllByType('Shader' as never);
  expect(shaders).toHaveLength(3);
  const thinkingOrb = renderer!.root.findByProps({ testID: 'living-light-thinking-orb' });
  expect(thinkingOrb.findAllByType('Canvas' as never)).toHaveLength(0);

  // Mutate shared values without re-rendering React and inspect uniforms directly.
  mockFrameTime = 2.5;
  (activeProgress as { set: (v: number) => void }).set(0.8);
  (expansionProgress as { set: (v: number) => void }).set(0.4);
  (audioLevel as { set: (v: number) => void }).set(0.9);
  (presence as { set: (v: number) => void }).set(1);
  (voiceTime as { set: (v: number) => void }).set(3.25);

  const composerUniforms = shaders[0].props.uniforms.get();
  expect(composerUniforms.uTime).toBe(2.5);
  expect(composerUniforms.uActive).toBe(0.8);
  expect(composerUniforms.uStreaming).toBe(0);
  expect(composerUniforms.uOpacity).toBe(1);
  expect(composerUniforms.uResolution).toEqual([320, 64]);

  const voiceUniforms = shaders[1].props.uniforms.get();
  expect(voiceUniforms.uTime).toBe(3.25);
  expect(voiceUniforms.uAudioLevel).toBe(0.9);
  expect(voiceUniforms.uPresence).toBe(1);
  expect(voiceUniforms.uPlacement).toBe(0);
  expect(voiceUniforms.uResolution).toEqual([300, 52]);
  expect(voiceUniforms.uAmber).toHaveLength(4);

  const approvalUniforms = shaders[2].props.uniforms.get();
  expect(approvalUniforms.uTime).toBe(2.5);
  expect(approvalUniforms.uResolution).toEqual([340, 260]);
  expect(approvalUniforms.uAmber).toHaveLength(4);
  expect(approvalUniforms.uEmerald).toHaveLength(4);

  act(() => {
    renderer!.unmount();
  });
});

test('useShaderClock shares a single AppState listener across concurrent hooks and honors initialTime', () => {
  const removeListener = jest.fn();
  const addListenerSpy = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: removeListener } as never);

  const observedTimes: number[] = [];
  function MultiClockProbe({ index }: { index: number }) {
    const time = useShaderClock({
      active: false,
      initialTime: 1.8 + index,
      paused: true,
      reducedMotion: false,
      tier: 'ambient',
    });
    observedTimes[index] = time.get();
    return null;
  }

  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      createElement(
        Fragment,
        null,
        createElement(MultiClockProbe, { index: 0 }),
        createElement(MultiClockProbe, { index: 1 }),
        createElement(MultiClockProbe, { index: 2 }),
      ),
    );
  });

  expect(addListenerSpy).toHaveBeenCalledTimes(1);
  expect(observedTimes).toEqual([1.8, 2.8, 3.8]);
  expect(removeListener).not.toHaveBeenCalled();

  act(() => {
    renderer!.unmount();
  });
  expect(removeListener).toHaveBeenCalledTimes(1);
});

test('useShaderClock advances unthrottled at 165Hz on Android ambient without 30fps clamping', () => {
  const originalOS = Platform.OS;
  Platform.OS = 'android';
  function ClockProbe() {
    useShaderClock({ active: true, paused: false, reducedMotion: false, tier: 'ambient' });
    return null;
  }

  let renderer: ReactTestRenderer;
  try {
    act(() => {
      renderer = create(createElement(ClockProbe));
    });
    expect(mockSetActive).toHaveBeenLastCalledWith(true);

    mockSharedSet.mockClear();
    capturedFrameCb?.({ timeSincePreviousFrame: 6.06 });
    expect(mockSharedSet).toHaveBeenCalledTimes(1);
    expect(mockSharedSet.mock.calls[0]?.[0]).toBeCloseTo(0.00606, 5);
  } finally {
    act(() => {
      renderer!.unmount();
    });
    Platform.OS = originalOS;
  }
});

test('keeps idle composer and waiting approval clocks stopped until active/submitting', () => {
  const ComposerDecoration = livingLightVisualThemePack.surfaces.composer!;
  const ApprovalDecoration = livingLightVisualThemePack.surfaces.approval!;

  const activeZero = makeShared(0);
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      createElement(ComposerDecoration, {
        activeProgress: activeZero,
        colorScheme: 'dark',
        cornerRadius: 26,
        paused: false,
        reducedMotion: false,
        streaming: false,
      }),
    );
  });
  expect(mockSetActive).toHaveBeenLastCalledWith(false);

  mockSetActive.mockClear();
  const activeOne = makeShared(1);
  act(() => {
    renderer!.update(
      createElement(ComposerDecoration, {
        activeProgress: activeOne,
        colorScheme: 'dark',
        cornerRadius: 26,
        paused: false,
        reducedMotion: false,
        streaming: false,
      }),
    );
  });
  expect(mockSetActive).toHaveBeenCalledWith(true);

  mockSetActive.mockClear();
  act(() => {
    renderer!.update(
      createElement(ApprovalDecoration, {
        attentionVariant: 'approval',
        colorScheme: 'dark',
        isSubmitting: false,
        paused: false,
        reducedMotion: false,
        topCornerRadius: 32,
      }),
    );
  });
  expect(mockSetActive).toHaveBeenLastCalledWith(false);

  act(() => {
    renderer!.update(
      createElement(ApprovalDecoration, {
        attentionVariant: 'approval',
        colorScheme: 'dark',
        isSubmitting: true,
        paused: false,
        reducedMotion: false,
        topCornerRadius: 32,
      }),
    );
  });
  expect(mockSetActive).toHaveBeenLastCalledWith(true);

  act(() => {
    renderer!.unmount();
  });
});

test('usePreparedVisualThemePack returns null while prewarming on empty cache and resolves once ready', () => {
  function Probe({ id }: { id: 'default' | 'living-light' }) {
    const pack = usePreparedVisualThemePack(id);
    return createElement(Text, { testID: 'prepared-id' }, pack?.id ?? 'null');
  }

  expect(isVisualThemePackReady('living-light')).toBe(false);

  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Probe, { id: 'living-light' }));
  });
  expect(renderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe('null');

  act(() => {
    jest.runAllTimers();
  });
  expect(isVisualThemePackReady('living-light')).toBe(true);
  expect(renderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe('living-light');

  act(() => {
    renderer!.unmount();
  });

  // Subsequent mount reads cached pack synchronously with zero fallback frame.
  let cachedRenderer: ReactTestRenderer;
  act(() => {
    cachedRenderer = create(createElement(Probe, { id: 'living-light' }));
  });
  expect(cachedRenderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe(
    'living-light',
  );
  act(() => {
    cachedRenderer!.unmount();
  });
});

test('usePreparedVisualThemePack returns null when switching from default to uncached living-light', () => {
  function Probe({ id }: { id: 'default' | 'living-light' }) {
    const pack = usePreparedVisualThemePack(id);
    return createElement(Text, { testID: 'prepared-id' }, pack?.id ?? 'null');
  }

  expect(isVisualThemePackReady('living-light')).toBe(false);

  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Probe, { id: 'default' }));
  });
  expect(renderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe('null');

  act(() => {
    renderer!.update(createElement(Probe, { id: 'living-light' }));
  });
  expect(renderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe('null');

  act(() => {
    jest.runAllTimers();
  });
  expect(isVisualThemePackReady('living-light')).toBe(true);
  expect(renderer!.root.findByProps({ testID: 'prepared-id' }).props.children).toBe('living-light');

  act(() => {
    renderer!.unmount();
  });
});
