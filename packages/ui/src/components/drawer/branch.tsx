import { type ComponentProps, type ReactNode, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useUniwind } from 'uniwind';

import { ContentStack } from '../../layout/content-stack';
import { getSidebarSurface } from '../../materials/sidebar-surface';
import { fadeExit, fadeFastEnter, rowLayoutTransition } from '../../motion/presets';
import { cn } from '../../utils';
import { pressSurface } from '../../utils/press-surface';
import { useThemeColor } from '../../utils/use-theme-color';
import { DisclosureChevron } from '../disclosure';
import { getDrawerBranchLayout } from './branch-layout';
import { useDrawerBranchRow } from './branch-viewport';
import { DrawerPressable } from './pressable';
import { SIDEBAR_LEADING_SIZE, SIDEBAR_ROW_GAP, SIDEBAR_ROW_INSET } from './row';
import { useBranchCanvas } from './use-branch-canvas';

export type DrawerBranchAncestor = { continues: boolean };
type BranchPosition = {
  depth: number;
  /** Trunks of earlier ancestors which still have a later visible sibling. */
  ancestorContinuations: readonly DrawerBranchAncestor[];
};
export type DrawerBranchPosition = BranchPosition &
  (
    | { kind: 'item'; hasFollowingSibling: boolean; expanded: boolean; onSelectedPath: boolean }
    | { kind: 'continuation' }
  );
export type DrawerBranchAction = {
  expanded: boolean;
  toggle(): void;
};

/** Reserves real tree indentation; the row owns its own 12pt text gap. */
export function DrawerBranchLeading({ leading, depth }: { leading?: ReactNode; depth: number }) {
  const rail = <View style={{ width: getDrawerBranchLayout(depth).indentation }} />;
  return leading ? (
    <View className="flex-row items-center" style={{ gap: SIDEBAR_ROW_GAP }}>
      {leading}
      {rail}
    </View>
  ) : (
    rail
  );
}

export type DrawerBranchCanvasOptions = { pressed?: boolean };
export type DrawerBranchRenderCanvas = (
  content: ReactNode,
  options?: DrawerBranchCanvasOptions,
) => ReactNode;

type DrawerBranchFrameProps = {
  children: (renderCanvas: DrawerBranchRenderCanvas) => ReactNode;
  position?: DrawerBranchPosition;
  leading?: ReactNode;
  selected?: boolean;
  disclosure?: ReactNode;
} & Pick<ComponentProps<typeof Animated.View>, 'layout' | 'exiting'>;

/** Selection covers the complete row; callers wrap its canvas in stationary interaction targets. */
export function DrawerBranchFrame({
  position,
  animateLayout,
  fadeOnExit,
  ...rest
}: Omit<DrawerBranchFrameProps, 'layout' | 'exiting'> & {
  animateLayout?: boolean;
  fadeOnExit?: boolean;
}) {
  // In tree mode the disclosure height moves sibling rows with the clip.
  const props = {
    ...rest,
    layout: animateLayout ? rowLayoutTransition : undefined,
    exiting: fadeOnExit ? fadeExit : undefined,
  };
  return position ? (
    <PositionedDrawerBranchFrame {...props} position={position} />
  ) : (
    <FlatSidebarRowFrame {...props} />
  );
}

const sidebarRowFrameClassName = cn(
  'relative min-h-11 flex-row items-stretch',
  pressSurface.list.itemRadiusClassName,
);
const renderFlatCanvas: DrawerBranchRenderCanvas = (content, options) =>
  options === undefined ? (
    content
  ) : (
    <View className="relative">
      {options.pressed ? (
        <View
          pointerEvents="none"
          className={cn(
            'absolute inset-x-0 inset-y-0.5 bg-sidebar-accent',
            pressSurface.list.itemRadiusClassName,
          )}
        />
      ) : null}
      {content}
    </View>
  );

function FlatSidebarRowFrame({
  children,
  disclosure,
  exiting,
  layout,
  selected,
}: DrawerBranchFrameProps) {
  return (
    <Animated.View
      layout={layout}
      exiting={exiting}
      className={cn(sidebarRowFrameClassName, selected && 'bg-secondary/70')}
    >
      <ContentStack size="remaining">{children(renderFlatCanvas)}</ContentStack>
      {disclosure}
    </Animated.View>
  );
}

function PositionedDrawerBranchFrame({
  children,
  position,
  leading,
  selected = false,
  disclosure,
  layout,
  exiting,
}: DrawerBranchFrameProps & { position: DrawerBranchPosition }) {
  const [height, setHeight] = useState(44);
  const { ref, viewport } = useDrawerBranchRow(position.depth);
  const { width, canvasStyle } = useBranchCanvas(
    position.depth,
    position.depth > 0 ? viewport?.offset : undefined,
  );
  return (
    <Animated.View
      ref={ref}
      collapsable={false}
      layout={layout}
      exiting={exiting}
      className={cn(sidebarRowFrameClassName, selected && 'bg-secondary/70')}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
        viewport?.refresh();
      }}
    >
      <View
        className="min-w-0 flex-1 overflow-hidden"
        onLayout={(event) => width.set(event.nativeEvent.layout.width)}
      >
        {children((content, options) => (
          <View className="relative">
            {options?.pressed ? (
              <View
                pointerEvents="none"
                className={cn(
                  'absolute inset-x-0 inset-y-0.5 bg-sidebar-accent',
                  pressSurface.list.itemRadiusClassName,
                )}
              />
            ) : null}
            <Animated.View className="relative" style={canvasStyle}>
              {content}
              <DrawerBranchRail
                position={position}
                height={height}
                leading={Boolean(leading)}
                selected={selected}
              />
            </Animated.View>
          </View>
        ))}
      </View>
      {disclosure}
    </Animated.View>
  );
}

function DrawerBranchRail({
  position,
  height,
  leading,
  selected,
}: {
  position: DrawerBranchPosition;
  height: number;
  leading: boolean;
  selected: boolean;
}) {
  const { theme } = useUniwind();
  const [foreground, line, surface] = useThemeColor([
    'foreground',
    'muted-foreground',
    getSidebarSurface(theme).token,
  ]);
  const layout = getDrawerBranchLayout(position.depth, position.ancestorContinuations);
  const x = SIDEBAR_ROW_INSET + layout.indentation;
  const center = height / 2;
  const parent = SIDEBAR_ROW_INSET + layout.parentIndentation;
  const onPath = position.kind === 'item' && position.onSelectedPath;
  return (
    <Svg
      accessible={false}
      pointerEvents="none"
      width={x + 4}
      height={height}
      style={{
        position: 'absolute',
        top: 0,
        left: leading ? SIDEBAR_LEADING_SIZE + SIDEBAR_ROW_GAP : 0,
      }}
    >
      {layout.ancestorIndentations.map((indentation) => (
        <Line
          key={indentation}
          x1={SIDEBAR_ROW_INSET + indentation}
          x2={SIDEBAR_ROW_INSET + indentation}
          y1={0}
          y2={height}
          stroke={line}
          strokeWidth={1.35}
        />
      ))}
      {position.depth > 0 ? (
        position.kind === 'continuation' ? (
          <Line x1={parent} x2={parent} y1={0} y2={center} stroke={line} strokeWidth={1.35} />
        ) : (
          <>
            {position.hasFollowingSibling ? (
              <Line x1={parent} x2={parent} y1={0} y2={height} stroke={line} strokeWidth={1.35} />
            ) : null}
            <Path
              d={`M ${parent} 0 V ${center - 8} Q ${parent} ${center} ${parent + 8} ${center} H ${x}`}
              fill="none"
              stroke={onPath ? foreground : line}
              strokeWidth={onPath ? 1.8 : 1.35}
            />
          </>
        )
      ) : null}
      {position.kind === 'item' ? (
        <>
          {position.expanded ? (
            <Line
              x1={x}
              x2={x}
              y1={center}
              y2={height}
              stroke={onPath ? foreground : line}
              strokeWidth={1.35}
            />
          ) : null}
          <Circle
            cx={x}
            cy={center}
            r={3}
            stroke={selected ? foreground : line}
            strokeWidth={1.5}
            fill={selected ? foreground : surface}
          />
        </>
      ) : null}
    </Svg>
  );
}

/** A sibling of the navigation/menu target, so expanding never navigates. */
export function DrawerBranchToggle({
  action,
  accessibilityLabel,
  testID,
  disabled,
}: {
  action: DrawerBranchAction;
  accessibilityLabel: string;
  testID?: string;
  disabled?: boolean;
}) {
  return (
    <DrawerPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: action.expanded, disabled }}
      disabled={disabled}
      onPress={action.toggle}
      variant="branch"
      testID={testID}
    >
      <DisclosureChevron expanded={action.expanded} />
    </DrawerPressable>
  );
}

export function DrawerSelection({
  children,
  fadeOnExit,
}: {
  children: ReactNode;
  fadeOnExit: boolean;
}) {
  return (
    <Animated.View entering={fadeFastEnter} exiting={fadeOnExit ? fadeExit : undefined}>
      {children}
    </Animated.View>
  );
}
