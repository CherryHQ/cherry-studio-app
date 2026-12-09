import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { clearShaderCacheForTests } from '../engine/shader-cache';
import {
  KINETIC_STARDUST_APPROVAL_SKSL,
  KINETIC_STARDUST_COMPOSER_SKSL,
  KINETIC_STARDUST_VOICE_SKSL,
} from '../packs/kinetic-stardust/shaders';
import {
  LIQUID_MERCURY_APPROVAL_SKSL,
  LIQUID_MERCURY_COMPOSER_SKSL,
  LIQUID_MERCURY_VOICE_SKSL,
} from '../packs/liquid-mercury/shaders';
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
import { resolveVisualThemePack } from '../registry';

const mockUseDerivedValue = jest.fn((fn: () => unknown, ..._rest: unknown[]) => ({ get: fn }));
const mockUseAnimatedReaction = jest.fn();
const mockUseAnimatedStyle = jest.fn((fn: () => unknown, ..._rest: unknown[]) => fn());

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const { useRef } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { View },
    cancelAnimation: jest.fn(),
    Easing: { bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { Never: 'never', System: 'system' },
    useAnimatedReaction: (...args: unknown[]) => mockUseAnimatedReaction(...args),
    useAnimatedStyle: (fn: () => unknown, ...rest: unknown[]) => mockUseAnimatedStyle(fn, ...rest),
    useDerivedValue: (fn: () => unknown, ...rest: unknown[]) => mockUseDerivedValue(fn, ...rest),
    useFrameCallback: () => ({ setActive: jest.fn() }),
    useSharedValue: <T>(initial: T) => {
      const ref = useRef<T | null>(null);
      if (ref.current === null) ref.current = initial;
      return {
        get: () => ref.current as T,
        set: (next: T) => {
          ref.current = next;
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
      Make: (source: string) => ({ source }),
    },
  },
}));

function makeShared<T>(initial: T) {
  let value = initial;
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  } as never;
}

const PACK_SHADERS = [
  {
    id: 'living-light',
    prefix: 'living-light',
    resolutionScale: 0.5,
    sksl: {
      approval: LIVING_LIGHT_APPROVAL_SKSL,
      composer: LIVING_LIGHT_COMPOSER_SKSL,
      voice: LIVING_LIGHT_VOICE_SKSL,
    },
  },
  {
    id: 'liquid-mercury',
    prefix: 'liquid-mercury',
    resolutionScale: 0.5,
    sksl: {
      approval: LIQUID_MERCURY_APPROVAL_SKSL,
      composer: LIQUID_MERCURY_COMPOSER_SKSL,
      voice: LIQUID_MERCURY_VOICE_SKSL,
    },
  },
  {
    id: 'kinetic-stardust',
    prefix: 'kinetic-stardust',
    resolutionScale: 1,
    sksl: {
      approval: KINETIC_STARDUST_APPROVAL_SKSL,
      composer: KINETIC_STARDUST_COMPOSER_SKSL,
      voice: KINETIC_STARDUST_VOICE_SKSL,
    },
  },
  {
    id: 'solar-amber',
    prefix: 'solar-amber',
    resolutionScale: 0.5,
    sksl: {
      approval: SOLAR_AMBER_APPROVAL_SKSL,
      composer: SOLAR_AMBER_COMPOSER_SKSL,
      voice: SOLAR_AMBER_VOICE_SKSL,
    },
  },
] as const;

function parseDeclaredUniforms(sksl: string): string[] {
  return [...sksl.matchAll(/\buniform\s+\w+\s+(u[A-Z]\w*)\s*;/g)].map((m) => m[1]).sort();
}

beforeEach(() => {
  jest.clearAllMocks();
  clearShaderCacheForTests();
});

test('all 12 pack shaders uphold geometry, seam-free trig, edge feathering, and premultiplied output contracts', () => {
  for (const entry of PACK_SHADERS) {
    for (const [slot, sksl] of Object.entries(entry.sksl)) {
      expect(sksl).not.toMatch(/\bpow\s*\(/);
      expect(sksl).not.toMatch(/\bfloat\s+sdRoundedBox\s*\(/);
      expect(sksl).toMatch(/half4\(\s*half3\(/);

      for (const match of sksl.matchAll(
        /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g,
      )) {
        expect(Number(match[1])).toBeLessThanOrEqual(Number(match[2]));
      }

      if (slot === 'composer') {
        expect(sksl).toContain('sdPillBox(');
        expect(sksl).toContain('perimeterPhase(');
        expect(sksl).toContain('composerBleedFade(');
        expect(sksl).toContain('uniform float uCornerCurve;');
        // Note: perimeterPhase helper itself uses atan on quadrant-guarded coordinates; the main
        // shader body (after `${...}` helpers) must use perimeterPhase rather than raw atan.
        const mainBody = sksl.slice(sksl.indexOf('half4 main('));
        expect(mainBody).not.toMatch(/\batan\s*\(/);
      }

      if (slot === 'approval') {
        expect(sksl).toContain('sdPillBox(');
        expect(sksl).toContain('composerBleedFade(');
        expect(sksl).toContain('uniform float uCornerCurve;');
      }

      if (slot === 'voice') {
        expect(sksl).toContain('voiceEdgeFade(');
        expect(sksl).toContain('voiceStageVerticalFade(');
        expect(sksl).toContain('voiceBackdropVerticalFade(');
        expect(sksl).toContain('softEnergy(');
      }
    }
  }

  expect(KINETIC_STARDUST_COMPOSER_SKSL).toContain('cellCenter');
  expect(KINETIC_STARDUST_COMPOSER_SKSL).toContain('innerSafe');
  expect(KINETIC_STARDUST_COMPOSER_SKSL).toContain('outerSafe');
  expect(KINETIC_STARDUST_VOICE_SKSL).toContain('edgeSafe');
  expect(SOLAR_AMBER_COMPOSER_SKSL).toContain('periodicCircleFlare(');
});

test('all 4 GPU packs bind exact bidirectional uniform names, mount 0 Skia canvases for thinking, and omit Reanimated native dependency arrays', () => {
  const activeProgress = makeShared(1);
  const audioLevel = makeShared(0.4);
  const audioPeak = makeShared(0.6);
  const phaseCode = makeShared(2);
  const presence = makeShared(1);
  const time = makeShared(1.5);

  const setCanvasOnSize = (
    renderer: ReactTestRenderer,
    testID: string,
    width: number,
    height: number,
  ) => {
    const surfaceView = renderer.root.findByProps({ testID });
    const canvas = surfaceView.findByType('Canvas' as never);
    expect(canvas.props.onSize).toBeDefined();
    expect(surfaceView.props.onLayout).toBeUndefined();
    canvas.props.onSize.set({ height, width });
  };

  for (const entry of PACK_SHADERS) {
    const pack = resolveVisualThemePack(entry.id);
    expect(pack).not.toBeNull();

    const ComposerDecoration = pack!.surfaces.composer!;
    const VoiceRenderer = pack!.surfaces.voice!;
    const ApprovalDecoration = pack!.surfaces.approval!;
    const ThinkingDecoration = pack!.surfaces.thinking!;

    let renderer: ReactTestRenderer;
    act(() => {
      renderer = create(
        createElement(
          'View',
          null,
          createElement(ComposerDecoration, {
            activeProgress,
            colorScheme: 'light',
            cornerRadius: 26,
            paused: false,
            reducedMotion: false,
            streaming: true,
          }),
          createElement(VoiceRenderer, {
            audioLevel,
            audioPeak,
            colorScheme: 'light',
            height: 220,
            paused: false,
            phase: 'listening',
            phaseCode,
            placement: 'stage',
            presence,
            rawLevel: audioLevel,
            reducedMotion: false,
            time,
            tokens: {},
            width: 390,
          }),
          createElement(ApprovalDecoration, {
            attentionVariant: 'approval',
            colorScheme: 'dark',
            isSubmitting: false,
            paused: false,
            reducedMotion: false,
            topCornerRadius: 32,
          }),
          createElement(ThinkingDecoration, {
            colorScheme: 'dark',
            mode: 'reasoning',
            paused: false,
            reducedMotion: false,
          }),
        ),
      );
    });

    const canvases = renderer!.root.findAllByType('Canvas' as never);
    expect(canvases).toHaveLength(3);
    const thinkingOrb = renderer!.root.findByProps({ testID: `${entry.prefix}-thinking-orb` });
    expect(thinkingOrb.findAllByType('Canvas' as never)).toHaveLength(0);

    const scale = entry.resolutionScale;
    setCanvasOnSize(renderer!, `${entry.prefix}-composer-shader`, 360 * scale, 120 * scale);
    setCanvasOnSize(renderer!, `${entry.prefix}-voice-stage-shader`, 390 * scale, 220 * scale);
    setCanvasOnSize(renderer!, `${entry.prefix}-approval-shader`, 360 * scale, 240 * scale);

    const shaders = renderer!.root.findAllByType('Shader' as never);
    expect(shaders).toHaveLength(3);

    const slots = ['composer', 'voice', 'approval'] as const;
    slots.forEach((slot, idx) => {
      const provided = shaders[idx].props.uniforms.get();
      const providedKeys = Object.keys(provided).sort();
      const declaredKeys = parseDeclaredUniforms(entry.sksl[slot]);
      expect(providedKeys).toEqual(declaredKeys);
    });

    expect(shaders[0].props.uniforms.get().uResolution).toEqual([360, 120]);
    expect(shaders[1].props.uniforms.get().uResolution).toEqual([390, 220]);
    expect(shaders[2].props.uniforms.get().uResolution).toEqual([360, 240]);

    act(() => {
      renderer!.unmount();
    });
  }

  for (const call of mockUseDerivedValue.mock.calls) {
    expect(call).toHaveLength(1);
  }
  for (const call of mockUseAnimatedReaction.mock.calls) {
    expect(call).toHaveLength(2);
  }
  for (const call of mockUseAnimatedStyle.mock.calls) {
    expect(call).toHaveLength(1);
  }
});
