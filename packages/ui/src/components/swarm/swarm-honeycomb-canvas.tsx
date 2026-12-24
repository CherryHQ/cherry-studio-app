import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import {
  cancelAnimation,
  createAnimatedComponent,
  ReduceMotion,
  type SharedValue,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Path } from 'react-native-svg';

import { haptics } from '../../haptics';
import { Inline } from '../../layout/content-stack';
import { useLiveReducedMotion } from '../../motion-preferences';
import { easing } from '../../motion/tokens';
import { cn } from '../../utils';
import { useThemeColor } from '../../utils/use-theme-color';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { Typography } from '../typography';
import { SwarmMemberStatusCue } from './swarm-member-status-cue';
import type {
  SwarmMemberVisualStatus,
  SwarmStageDelivery,
  SwarmStageMemberItem,
  SwarmStageViewProps,
} from './swarm.types';

const AnimatedCircle = createAnimatedComponent(Circle);
const AnimatedPath = createAnimatedComponent(Path);

const HEX_RADIUS = 30;
const HEX_CORNER_RADIUS = 7;
const STEP_X = Math.round(Math.sqrt(3) * HEX_RADIUS) + 8;
const STEP_Y = Math.round(1.5 * HEX_RADIUS) + 8;
const DEFAULT_CANVAS_WIDTH = 328;
const TOP_PADDING = 48;
const BOTTOM_PILL_CLEARANCE = 56;
const PACKET_DURATION_1X_MS = 850;
const PACKET_DURATION_2X_MS = 420;
const BREATH_DURATION_MS = 1800;

const BASE_CLUSTER_SLOTS: readonly (readonly [col: number, row: number])[] = [
  [0, 0],
  [-0.5, 1],
  [0.5, 1],
  [-1.5, 1],
  [1.5, 1],
  [0, 2],
  [-1, 2],
  [1, 2],
  [-2, 2],
  [2, 2],
  [-0.5, 3],
  [0.5, 3],
];

type PositionedMember = {
  readonly member: SwarmStageMemberItem;
  readonly x: number;
  readonly y: number;
};

type LatticeHex = {
  readonly key: string;
  readonly d: string;
};

type DeliveryArcGeometry = {
  readonly key: string;
  readonly d: string;
  readonly x0: number;
  readonly y0: number;
  readonly cx: number;
  readonly cy: number;
  readonly x1: number;
  readonly y1: number;
  readonly recipientX: number;
  readonly recipientY: number;
};

/** Generates a pointy-top rounded hexagon SVG path centered at `(cx, cy)`. */
function roundedHexPath(cx: number, cy: number, radius: number, cornerRadius: number): string {
  const vertices = Array.from({ length: 6 }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    return {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  });

  const parts: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    const prev = vertices[(index + 5) % 6]!;
    const curr = vertices[index]!;
    const next = vertices[(index + 1) % 6]!;

    const dx1 = prev.x - curr.x;
    const dy1 = prev.y - curr.y;
    const len1 = Math.hypot(dx1, dy1) || 1;
    const startX = curr.x + (dx1 / len1) * cornerRadius;
    const startY = curr.y + (dy1 / len1) * cornerRadius;

    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2) || 1;
    const endX = curr.x + (dx2 / len2) * cornerRadius;
    const endY = curr.y + (dy2 / len2) * cornerRadius;

    parts.push(
      index === 0
        ? `M ${startX.toFixed(1)} ${startY.toFixed(1)}`
        : `L ${startX.toFixed(1)} ${startY.toFixed(1)}`,
    );
    parts.push(`Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function curvedCableControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bend = 16,
): { readonly cx: number; readonly cy: number; readonly d: string } {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = mx + nx * bend;
  const cy = my + ny * bend;
  return {
    cx,
    cy,
    d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
  };
}

function getSlotCoordinates(index: number): readonly [col: number, row: number] {
  const preset = BASE_CLUSTER_SLOTS[index];
  if (preset) return preset;
  const overflow = index - BASE_CLUSTER_SLOTS.length;
  const row = 4 + Math.floor(overflow / 4);
  const lane = overflow % 4;
  const col = lane - 1.5;
  return [col, row];
}

function layoutHoneycombMembers(
  members: readonly SwarmStageMemberItem[],
  width: number,
): { readonly nodes: readonly PositionedMember[]; readonly canvasHeight: number } {
  const safeWidth = Math.max(240, width);
  const centerX = safeWidth / 2;
  const minX = HEX_RADIUS + 12;
  const maxX = safeWidth - HEX_RADIUS - 12;
  // Compress horizontal pitch gently on narrower viewports when >3 workers sit on a row.
  const effectiveStepX = Math.min(STEP_X, Math.max(48, (safeWidth - 2 * HEX_RADIUS - 24) / 3.2));

  let maxRow = 0;
  const nodes = members.map((member, index) => {
    const [col, row] = getSlotCoordinates(index);
    if (row > maxRow) maxRow = row;
    const rawX = centerX + col * effectiveStepX;
    const x = Math.max(minX, Math.min(maxX, rawX));
    const y = TOP_PADDING + row * STEP_Y;
    return { member, x, y };
  });

  const canvasHeight = Math.max(
    158,
    TOP_PADDING + maxRow * STEP_Y + HEX_RADIUS + BOTTOM_PILL_CLEARANCE,
  );
  return { nodes, canvasHeight };
}

function buildBackgroundLattice(width: number, height: number): readonly LatticeHex[] {
  const cols = Math.ceil(width / STEP_X) + 2;
  const rows = Math.ceil(height / STEP_Y) + 2;
  const items: LatticeHex[] = [];
  for (let row = 0; row < rows; row += 1) {
    const offsetX = row % 2 === 1 ? STEP_X / 2 : 0;
    for (let col = -1; col < cols; col += 1) {
      const cx = col * STEP_X + offsetX + 12;
      const cy = row * STEP_Y + 14;
      items.push({
        key: `lattice-${row}-${col}`,
        d: roundedHexPath(cx, cy, HEX_RADIUS, HEX_CORNER_RADIUS),
      });
    }
  }
  return items;
}

function statusCornerClassName(status: SwarmMemberVisualStatus): string {
  switch (status) {
    case 'done':
      return 'bg-success';
    case 'blocked':
      return 'bg-warning';
    case 'working':
      return 'bg-foreground';
    case 'waiting':
    case 'stopped':
      return 'bg-muted-foreground';
  }
}

/** UI-thread flowing dashed Bezier cable for an active handoff edge. */
function AnimatedDeliveryCable({
  arc,
  dashCycle,
  strokeColor,
}: {
  readonly arc: DeliveryArcGeometry;
  readonly dashCycle: SharedValue<number>;
  readonly strokeColor: string;
}) {
  const cableProps = useAnimatedProps(() => ({
    strokeDashoffset: -14 * dashCycle.get(),
  }));

  return (
    <AnimatedPath
      animatedProps={cableProps}
      d={arc.d}
      fill="none"
      stroke={strokeColor}
      strokeDasharray="4 3"
      strokeWidth={1.75}
    />
  );
}

/**
 * UI-thread traveling handoff packet (glowing halo + core dot along exact quadratic Bezier
 * `B(t) = (1-t)²P0 + 2(1-t)tPc + t²P1`) plus synchronized arrival pulse ring on the recipient hex.
 */
function AnimatedDeliveryPacket({
  arc,
  packetProgress,
  strokeColor,
}: {
  readonly arc: DeliveryArcGeometry;
  readonly packetProgress: SharedValue<number>;
  readonly strokeColor: string;
}) {
  const { cx, cy, recipientX, recipientY, x0, x1, y0, y1 } = arc;

  const haloProps = useAnimatedProps(() => {
    const t = packetProgress.get();
    const mt = 1 - t;
    const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const py = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    const visible = t > 0.01 && t < 0.99 ? 1 : 0;
    const wave = Math.sin(Math.PI * t);
    return {
      cx: px,
      cy: py,
      r: 5 + 3.5 * wave,
      opacity: visible * 0.28 * wave,
    };
  });

  const coreProps = useAnimatedProps(() => {
    const t = packetProgress.get();
    const mt = 1 - t;
    const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const py = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    const visible = t > 0.01 && t < 0.99 ? 1 : 0;
    return {
      cx: px,
      cy: py,
      opacity: visible,
    };
  });

  const arrivalProps = useAnimatedProps(() => {
    const t = packetProgress.get();
    if (t <= 0.72 || t >= 1) {
      return { r: HEX_RADIUS, strokeOpacity: 0 };
    }
    const local = (t - 0.72) / 0.28;
    return {
      r: HEX_RADIUS + local * 8,
      strokeOpacity: 0.45 * (1 - local),
    };
  });

  return (
    <G>
      <AnimatedCircle
        animatedProps={arrivalProps}
        cx={recipientX}
        cy={recipientY}
        fill="none"
        r={HEX_RADIUS}
        stroke={strokeColor}
        strokeWidth={1.5}
      />
      <Circle cx={x1} cy={y1} fill={strokeColor} r={3} />
      <AnimatedCircle animatedProps={haloProps} cx={x0} cy={y0} fill={strokeColor} r={5} />
      <AnimatedCircle animatedProps={coreProps} cx={x0} cy={y0} fill={strokeColor} r={3.25} />
    </G>
  );
}

/** Subtle UI-thread breathing halo around the active spotlight hex tile (`Rest = Silent` when idle). */
function AnimatedSpotlightRing({
  breath,
  strokeColor,
  x,
  y,
}: {
  readonly breath: SharedValue<number>;
  readonly strokeColor: string;
  readonly x: number;
  readonly y: number;
}) {
  const ringProps = useAnimatedProps(() => {
    const t = breath.get();
    if (t <= 0.005 || t >= 0.995) {
      return { r: HEX_RADIUS, strokeOpacity: 0 };
    }
    return {
      r: HEX_RADIUS + t * 9,
      strokeOpacity: 0.34 * (1 - t),
    };
  });

  return (
    <AnimatedCircle
      animatedProps={ringProps}
      cx={x}
      cy={y}
      fill="none"
      r={HEX_RADIUS}
      stroke={strokeColor}
      strokeWidth={1.5}
    />
  );
}

export type SwarmHoneycombCanvasProps = {
  readonly animate?: boolean;
  readonly clusterLabel: string;
  readonly delivery?: SwarmStageDelivery;
  readonly deliveryEmptyLabel: string;
  readonly isLive: boolean;
  readonly isPlaying?: boolean;
  readonly members: readonly SwarmStageMemberItem[];
  readonly playbackRate?: 1 | 2;
  readonly pulseNonce?: number;
  readonly selectedMemberName?: string;
  readonly onSelectMember: (memberName: string) => void;
  readonly renderAvatar: SwarmStageViewProps['renderAvatar'];
};

/**
 * Airy DSHGo-inspired Honeycomb Stage topology rendered with `react-native-svg`,
 * 60fps UI-thread Reanimated handoff packets + spotlight breathing halos, and
 * `useThemeColor` tokens (full Light/Dark parity, zero hardcoded colors, `Rest = Silent`).
 */
export function SwarmHoneycombCanvas({
  animate = true,
  clusterLabel,
  delivery,
  deliveryEmptyLabel,
  isLive,
  isPlaying = false,
  members,
  onSelectMember,
  playbackRate = 1,
  pulseNonce = 0,
  renderAvatar,
  selectedMemberName,
}: SwarmHoneycombCanvasProps) {
  const [canvasWidth, setCanvasWidth] = useState(DEFAULT_CANVAS_WIDTH);
  const reducedMotion = useLiveReducedMotion();
  const [
    cardColor,
    borderColor,
    borderSubtleColor,
    borderStrongColor,
    foregroundColor,
    warningColor,
  ] = useThemeColor([
    'card',
    'border',
    'border-subtle',
    'border-strong',
    'foreground',
    'warning',
  ] as const);

  const { canvasHeight, nodes } = layoutHoneycombMembers(members, canvasWidth);
  const lattice = buildBackgroundLattice(canvasWidth, canvasHeight);
  const nodeByName = new Map(nodes.map((node) => [node.member.name, node]));
  const anchorNode = nodes[0];

  const structuralCables =
    anchorNode && nodes.length > 1
      ? nodes.slice(1).map((node, idx) => ({
          key: `cable-${anchorNode.member.name}-${node.member.name}`,
          d: curvedCableControlPoint(
            anchorNode.x,
            anchorNode.y,
            node.x,
            node.y,
            idx % 2 === 0 ? 12 : -12,
          ).d,
        }))
      : [];

  const deliverySender = delivery ? nodeByName.get(delivery.fromMember) : undefined;
  const deliveryArcs: readonly DeliveryArcGeometry[] =
    delivery && deliverySender
      ? delivery.toMembers
          .map((targetName) => nodeByName.get(targetName))
          .filter((node): node is PositionedMember => Boolean(node))
          .map((recipient) => {
            const dx = recipient.x - deliverySender.x;
            const dy = recipient.y - deliverySender.y;
            const dist = Math.hypot(dx, dy) || 1;
            const rimOffset = Math.min(HEX_RADIUS, dist / 2);
            const endX = recipient.x - (dx / dist) * rimOffset;
            const endY = recipient.y - (dy / dist) * rimOffset;
            const curve = curvedCableControlPoint(
              deliverySender.x,
              deliverySender.y,
              endX,
              endY,
              16,
            );
            return {
              key: `handoff-${deliverySender.member.name}-${recipient.member.name}`,
              d: curve.d,
              x0: deliverySender.x,
              y0: deliverySender.y,
              cx: curve.cx,
              cy: curve.cy,
              x1: endX,
              y1: endY,
              recipientX: recipient.x,
              recipientY: recipient.y,
            };
          })
      : [];

  const spotlightNode = nodes.find((node) => node.member.isSpotlight);
  const hasActiveMember = members.some(
    (member) => member.status === 'working' || member.status === 'blocked',
  );
  const shouldLoop = animate && !reducedMotion && (isPlaying || (isLive && hasActiveMember));
  const hasDeliveryArcs = deliveryArcs.length > 0;
  const deliverySignature = delivery
    ? `${delivery.seqLabel}:${delivery.fromMember}:${delivery.toMembers.join(',')}`
    : '';

  const packetProgress = useSharedValue(0);
  const dashCycle = useSharedValue(0);
  const breath = useSharedValue(0);
  const prevDeliveryKeyRef = useRef(deliverySignature);
  const prevPulseNonceRef = useRef(pulseNonce);

  useEffect(() => {
    const stepped =
      deliverySignature !== prevDeliveryKeyRef.current || pulseNonce !== prevPulseNonceRef.current;
    prevDeliveryKeyRef.current = deliverySignature;
    prevPulseNonceRef.current = pulseNonce;

    const canAnimate = animate && !reducedMotion;
    if (!canAnimate || !hasDeliveryArcs) {
      cancelAnimation(packetProgress);
      cancelAnimation(dashCycle);
      packetProgress.set(0);
      dashCycle.set(0);
      return;
    }

    const flightDuration = playbackRate === 2 ? PACKET_DURATION_2X_MS : PACKET_DURATION_1X_MS;

    if (shouldLoop) {
      packetProgress.set(0);
      packetProgress.set(
        withRepeat(
          withTiming(1, {
            duration: flightDuration,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          }),
          -1,
          false,
        ),
      );
      dashCycle.set(0);
      dashCycle.set(
        withRepeat(
          withTiming(1, {
            duration: flightDuration,
            easing: easing.linear,
            reduceMotion: ReduceMotion.Never,
          }),
          -1,
          false,
        ),
      );
    } else if (stepped) {
      cancelAnimation(dashCycle);
      dashCycle.set(0);
      packetProgress.set(0);
      packetProgress.set(
        withTiming(1, {
          duration: flightDuration,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
      );
    } else {
      // Settled idle swarm obeys Rest = Silent with 0 idle GPU/CPU.
      cancelAnimation(packetProgress);
      cancelAnimation(dashCycle);
      packetProgress.set(0);
      dashCycle.set(0);
    }

    return () => {
      cancelAnimation(packetProgress);
      cancelAnimation(dashCycle);
    };
  }, [
    animate,
    dashCycle,
    deliverySignature,
    hasDeliveryArcs,
    shouldLoop,
    packetProgress,
    playbackRate,
    pulseNonce,
    reducedMotion,
  ]);

  const shouldBreathe = shouldLoop && Boolean(spotlightNode);

  useEffect(() => {
    if (!shouldBreathe) {
      cancelAnimation(breath);
      breath.set(0);
      return;
    }
    breath.set(0);
    breath.set(
      withRepeat(
        withTiming(1, {
          duration: BREATH_DURATION_MS,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(breath);
    };
  }, [breath, shouldBreathe]);

  const focusedMember =
    (selectedMemberName
      ? members.find((member) => member.name === selectedMemberName)
      : undefined) ??
    members.find((member) => member.isSpotlight) ??
    (delivery ? members.find((member) => member.name === delivery.fromMember) : undefined);

  const pillText = delivery
    ? `${delivery.fromLabel} → ${delivery.toLabel} · ${delivery.seqLabel}`
    : clusterLabel || deliveryEmptyLabel;

  return (
    <View className="gap-2.5" testID="swarm-honeycomb-stage">
      <View
        className="relative overflow-hidden rounded-2xl border-continuous border border-border-subtle bg-background-subtle"
        onLayout={(event) => {
          const nextWidth = Math.round(event.nativeEvent.layout.width);
          if (nextWidth > 0 && Math.abs(nextWidth - canvasWidth) > 2) {
            setCanvasWidth(nextWidth);
          }
        }}
        style={{ height: canvasHeight }}
      >
        <Svg
          height={canvasHeight}
          pointerEvents="none"
          style={{ left: 0, position: 'absolute', top: 0 }}
          width={canvasWidth}
        >
          <G opacity={0.35}>
            {lattice.map((cell) => (
              <Path
                d={cell.d}
                fill="none"
                key={cell.key}
                stroke={borderSubtleColor}
                strokeWidth={1}
              />
            ))}
          </G>

          <G opacity={0.65}>
            {structuralCables.map((cable) => (
              <Path d={cable.d} fill="none" key={cable.key} stroke={borderColor} strokeWidth={1} />
            ))}
          </G>

          {deliveryArcs.map((arc) => (
            <AnimatedDeliveryCable
              arc={arc}
              dashCycle={dashCycle}
              key={arc.key}
              strokeColor={foregroundColor}
            />
          ))}

          {spotlightNode && shouldBreathe ? (
            <AnimatedSpotlightRing
              breath={breath}
              strokeColor={
                spotlightNode.member.status === 'blocked' ? warningColor : foregroundColor
              }
              x={spotlightNode.x}
              y={spotlightNode.y}
            />
          ) : null}

          {nodes.map(({ member, x, y }) => {
            const isSelected = selectedMemberName === member.name;
            const isActivePeer = member.isSender || member.isRecipient;
            const strokeColor =
              member.status === 'blocked'
                ? warningColor
                : member.isSpotlight || isSelected
                  ? foregroundColor
                  : isActivePeer
                    ? borderStrongColor
                    : borderSubtleColor;
            const strokeWidth =
              member.isSpotlight || isSelected || member.status === 'blocked' ? 1.75 : 1.15;

            return (
              <Path
                d={roundedHexPath(x, y, HEX_RADIUS, HEX_CORNER_RADIUS)}
                fill={cardColor}
                key={member.name}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
              />
            );
          })}

          {deliveryArcs.map((arc) => (
            <AnimatedDeliveryPacket
              arc={arc}
              key={`${arc.key}-packet`}
              packetProgress={packetProgress}
              strokeColor={foregroundColor}
            />
          ))}
        </Svg>

        {nodes.map(({ member, x, y }) => (
          <Pressable
            accessibilityLabel={`@${member.name}, ${member.statusLabel}`}
            accessibilityRole="button"
            className="absolute items-center justify-center"
            key={member.name}
            onPress={() => {
              haptics.selection();
              onSelectMember(member.name);
            }}
            style={{
              height: HEX_RADIUS * 2,
              left: x - HEX_RADIUS,
              top: y - HEX_RADIUS,
              width: HEX_RADIUS * 2,
            }}
            testID={`swarm-stage-member-${member.name}`}
          >
            <View className="relative items-center justify-center">
              <View className="overflow-hidden rounded-full bg-secondary">
                {renderAvatar(member.name, {
                  isSpotlight: shouldLoop && member.isSpotlight,
                  size: 32,
                })}
              </View>
              <View
                className={cn(
                  'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card',
                  statusCornerClassName(member.status),
                )}
              />
            </View>
          </Pressable>
        ))}

        <View className="absolute right-3 bottom-3 left-3 items-center" pointerEvents="none">
          <View
            className="max-w-full rounded-full border border-border-subtle bg-card px-3 py-1"
            testID="swarm-stage-delivery"
          >
            <Typography.Caption emphasis="medium" format="code" numberOfLines={1} tone="muted">
              {pillText}
            </Typography.Caption>
          </View>
        </View>
      </View>

      {focusedMember ? (
        <View
          className="gap-1.5 rounded-2xl border-continuous bg-card px-3.5 py-2.5"
          testID="swarm-stage-focus"
        >
          <Inline gap="control" justify="between">
            <Inline gap="compact" size="remaining">
              <View className="shrink-0 overflow-hidden rounded-full bg-secondary">
                {renderAvatar(focusedMember.name, { isSpotlight: false, size: 22 })}
              </View>
              <Typography.Compact emphasis="strong" format="code" numberOfLines={1}>
                @{focusedMember.name}
              </Typography.Compact>
              <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
                {focusedMember.roleLabel}
              </Typography.Caption>
            </Inline>
            <SwarmMemberStatusCue
              status={focusedMember.status}
              statusLabel={focusedMember.statusLabel}
            />
          </Inline>

          {focusedMember.latestText ? (
            <Typography.Caption numberOfLines={2} tone="subtle">
              {focusedMember.latestText}
            </Typography.Caption>
          ) : null}

          {focusedMember.pendingLabel || focusedMember.stopAction ? (
            <View className="flex-row items-center justify-between gap-2 pt-0.5">
              <Inline gap="tight" size="remaining">
                {focusedMember.pendingLabel ? (
                  <Badge label={focusedMember.pendingLabel} tone="warning" />
                ) : null}
              </Inline>
              {focusedMember.stopAction ? (
                <Button
                  disabled={focusedMember.stopAction.disabled}
                  haptic="light"
                  loading={focusedMember.stopAction.loading}
                  onPress={focusedMember.stopAction.onPress}
                  shape="pill"
                  size="sm"
                  testID={focusedMember.stopAction.testID}
                  variant="destructive"
                >
                  <Button.Label numberOfLines={1}>{focusedMember.stopAction.label}</Button.Label>
                </Button>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
