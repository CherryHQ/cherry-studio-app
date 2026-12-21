import {
  CHERRY_IP_STAR_PATH,
  CHERRY_IP_VIEWBOX,
  CHERRY_IP_X_EYE_LEFT_PATH,
  CHERRY_IP_X_EYE_RIGHT_PATH,
  type CherryIpState,
  computeCherryIpFrame,
  createCherryIpRig,
  resolveCherryIpPalette,
} from '@cherrystudio/cherry-avatar';

import { DEFAULT_EMPTY_AGENT_AVATAR } from '@/shared/data/types/agent';
import { resolveAgentFallbackArtwork } from '@/shared/data/types/agentAvatar';

// The Android overlay has no React root. Send one still frame per expression change,
// using the same rig, palette and layer order as CherryIpAvatar.
export function phoneAvatar(avatar: string | null | undefined, state: CherryIpState, dark = false) {
  const artwork = resolveAgentFallbackArtwork({ avatar });
  const { outfit, color } = artwork.kind === 'cherryIp' ? artwork : DEFAULT_EMPTY_AGENT_AVATAR;
  const palette = resolveCherryIpPalette(color, dark);
  const rig = createCherryIpRig({
    outfit,
    state,
    numericSize: 40,
    animated: false,
    trackMouse: false,
  });
  const frame = computeCherryIpFrame(rig, palette, true);
  const { accents } = frame;
  const face = [
    ...(frame.extra ?? []),
    { tag: 'path', d: frame.bodyPath, style: { fill: palette.body } },
    ...[frame.blushL, frame.blushR].map(({ cx, cy }) => ({
      tag: 'ellipse',
      cx,
      cy,
      rx: 8.5,
      ry: 4.8,
      style: { fill: palette.blush, opacity: frame.blushOpacity },
    })),
    ...[frame.eyeLPath, frame.eyeRPath].map((d) => ({
      tag: 'path',
      d,
      style: { fill: palette.eye, opacity: frame.eyeOpacity },
    })),
    ...[CHERRY_IP_X_EYE_LEFT_PATH, CHERRY_IP_X_EYE_RIGHT_PATH].map((d) => ({
      tag: 'path',
      d,
      style: {
        stroke: palette.eye,
        strokeWidth: 6,
        strokeLinecap: 'round',
        opacity: frame.xEyesOpacity,
      },
      transform: frame.xEyesTransform,
    })),
  ];
  const decorations = accents.visible
    ? [
        ...accents.dots.map(({ opacity, transform }, i) => ({
          tag: 'circle',
          r: i ? 5.3 : 3.6,
          style: { fill: palette.prop, opacity },
          transform,
        })),
        ...accents.stars.map(({ opacity, transform }) => ({
          tag: 'path',
          d: CHERRY_IP_STAR_PATH,
          style: { fill: '#FFB62E', opacity },
          transform,
        })),
        ...accents.lines
          .filter((line) => line.d)
          .map(({ opacity, d }) => ({
            tag: 'path',
            d,
            style: { stroke: palette.prop, strokeLinecap: 'round', strokeWidth: 4.2, opacity },
          })),
      ]
    : [];
  return JSON.stringify({
    viewBox: CHERRY_IP_VIEWBOX.split(' ').map(Number),
    transform: frame.spiritTransform,
    face,
    decorations,
  });
}
