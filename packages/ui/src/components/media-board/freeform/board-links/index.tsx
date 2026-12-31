import { Canvas, Group, Path } from '@shopify/react-native-skia';
import { useId } from 'react';
import { StyleSheet } from 'react-native';
import { type SharedValue, useDerivedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';

import { useThemeColor } from '../../../../utils/use-theme-color';
import {
  type BoardDrag,
  type BoardItem,
  boardWire,
  CARD_WIDTH,
  cardCenter,
  PORT_OFFSET,
} from '../../freeform-geometry';

const wireStyle = { style: 'stroke' } as const;

type Drag = SharedValue<BoardDrag | null>;
export type BoardCamera = {
  scale: SharedValue<number>;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
};

export function BoardGrid() {
  const id = useId().replace(/:/g, '');
  const color = useThemeColor('foreground');
  return (
    <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs>
        <Pattern id={id} patternUnits="userSpaceOnUse" width={20} height={20}>
          <Circle cx={10} cy={10} r={1} fill={color} fillOpacity={0.14} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

function Link({
  drag,
  from,
  to,
  color,
  selected,
}: {
  drag: Drag;
  from: BoardItem;
  to: BoardItem;
  color: string;
  selected: boolean;
}) {
  const path = useDerivedValue(() => {
    const moving = drag.get();
    const a = cardCenter(from, moving);
    const b = cardCenter(to, moving);
    return boardWire({ x: a.x + CARD_WIDTH / 2, y: a.y }, { x: b.x - CARD_WIDTH / 2, y: b.y });
  });
  return (
    <Path
      path={path}
      {...wireStyle}
      color={color}
      strokeWidth={selected ? 2 : 1.5}
      opacity={selected ? 0.85 : 0.35}
    />
  );
}

export function BoardLinks({
  camera,
  drag,
  edges,
  selectedId,
}: {
  camera: BoardCamera;
  drag: Drag;
  edges: { from: BoardItem; to: BoardItem }[];
  selectedId: string | null;
}) {
  const [base, accent] = useThemeColor(['muted-foreground', 'primary']);
  const { translateX, translateY, scale } = camera;
  const transform = useDerivedValue(() => [
    { translateX: translateX.get() },
    { translateY: translateY.get() },
    { scale: scale.get() },
  ]);
  const live = useDerivedValue(() => {
    const current = drag.get();
    if (!current?.port) return 'M0,0';
    const sign = current.port === 'input' ? -1 : 1;
    const anchor = { x: current.item.x + sign * (CARD_WIDTH / 2 + PORT_OFFSET), y: current.item.y };
    return sign > 0 ? boardWire(anchor, current.point) : boardWire(current.point, anchor);
  });
  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Group transform={transform}>
        {edges.map(({ from, to }) => {
          const selected = selectedId === from.id || selectedId === to.id;
          return (
            <Link
              key={`${from.id}>${to.id}`}
              drag={drag}
              from={from}
              to={to}
              color={selected ? accent : base}
              selected={selected}
            />
          );
        })}
        <Path path={live} color={accent} {...wireStyle} strokeWidth={2} />
      </Group>
    </Canvas>
  );
}
