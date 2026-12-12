import { createContext, use, useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, View } from 'react-native';

import { useVisualThemePack, type VoiceVisualRendererProps } from '../../visual-theme-contract';
import { DefaultMonochromeVoiceRenderer } from './default-monochrome-voice-renderer';
import { useVoiceVisualEngine } from './use-voice-visual-engine';
import type {
  VoiceVisualizerBackdropProps,
  VoiceVisualizerProps,
  VoiceVisualizerStageProps,
} from './voice-visualizer.types';

type VoiceVisualizerContextValue = Readonly<{
  baseRendererProps: Omit<VoiceVisualRendererProps, 'height' | 'placement' | 'width'>;
  clearBackground?: string;
  customRenderer?: VoiceVisualizerProps['renderer'];
}>;

const VoiceVisualizerContext = createContext<VoiceVisualizerContextValue | null>(null);

function VoiceVisualizerRoot({
  children,
  paused = false,
  phase,
  rawLevel,
  renderer,
}: VoiceVisualizerProps) {
  const themePack = useVisualThemePack();
  const engine = useVoiceVisualEngine({ paused, phase, rawLevel });

  const value = useMemo<VoiceVisualizerContextValue>(
    () => ({
      baseRendererProps: {
        audioLevel: engine.audioLevel,
        audioPeak: engine.audioPeak,
        colorScheme: engine.colorScheme,
        paused,
        phase,
        phaseCode: engine.phaseCode,
        presence: engine.presence,
        rawLevel,
        reducedMotion: engine.reducedMotion,
        time: engine.time,
        tokens: engine.tokens,
      },
      clearBackground: engine.clearBackground,
      customRenderer: renderer ?? themePack?.surfaces.voice,
    }),
    [
      engine.audioLevel,
      engine.audioPeak,
      engine.clearBackground,
      engine.colorScheme,
      engine.phaseCode,
      engine.presence,
      engine.reducedMotion,
      engine.time,
      engine.tokens,
      paused,
      phase,
      rawLevel,
      renderer,
      themePack?.surfaces.voice,
    ],
  );

  return <VoiceVisualizerContext value={value}>{children}</VoiceVisualizerContext>;
}

function VoiceVisualizerSlot({
  className,
  height,
  placement,
  testID,
}: {
  className?: string;
  height: number;
  placement: 'stage' | 'backdrop';
  testID?: string;
}) {
  const context = use(VoiceVisualizerContext);
  const [width, setWidth] = useState(0);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    setWidth((current) => (current === measured ? current : measured));
  }, []);

  if (!context || context.baseRendererProps.phase === 'idle') return null;

  const { baseRendererProps, clearBackground, customRenderer } = context;
  const CustomRenderer = customRenderer;
  const slotStyle = placement === 'backdrop' ? { height, width: '100%' as const } : undefined;

  return (
    <View
      className={className}
      onLayout={handleLayout}
      pointerEvents="none"
      style={slotStyle}
      testID={testID}
    >
      {CustomRenderer ? (
        <CustomRenderer
          {...baseRendererProps}
          height={height}
          placement={placement}
          width={width}
        />
      ) : (
        <DefaultMonochromeVoiceRenderer
          {...baseRendererProps}
          clearBackground={clearBackground}
          height={height}
          placement={placement}
          width={width}
        />
      )}
    </View>
  );
}

function VoiceVisualizerStage({ className, height = 52, testID }: VoiceVisualizerStageProps) {
  return (
    <VoiceVisualizerSlot className={className} height={height} placement="stage" testID={testID} />
  );
}

function VoiceVisualizerBackdrop({
  className,
  height = 132,
  host: Host,
  testID,
}: VoiceVisualizerBackdropProps) {
  const context = use(VoiceVisualizerContext);
  const slot = (
    <VoiceVisualizerSlot
      className={className}
      height={height}
      placement="backdrop"
      testID={testID}
    />
  );

  if (Host && context) {
    return (
      <Host>
        <VoiceVisualizerContext value={context}>{slot}</VoiceVisualizerContext>
      </Host>
    );
  }

  return slot;
}

VoiceVisualizerRoot.displayName = 'VoiceVisualizer';

export const VoiceVisualizer = Object.assign(VoiceVisualizerRoot, {
  Backdrop: VoiceVisualizerBackdrop,
  Stage: VoiceVisualizerStage,
});
