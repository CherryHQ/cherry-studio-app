import {
  CHERRY_IP_COLORS,
  CHERRY_IP_SHAPES,
  CHERRY_IP_VIEWBOX,
  type CherryIpColorId,
  type CherryIpOutfitId,
  type CherryIpTransform,
  computeCherryIpFrame,
  createCherryIpRig,
  DEFAULT_CHERRY_IP_COLOR,
  type ExtraElementSpec,
  type ExtraElementStyle,
  resolveCherryIpPalette,
} from '@cherrystudio/cherry-avatar';

import { escapeHtml } from '@/shared/utils/escapeHtml';

const EXPORT_AVATAR_NUMERIC_SIZE = 28;

/** Render a static, self-contained inline SVG matching CherryIpAvatar's idle presentation. */
export function renderCherryIpAvatarSvg(
  outfit: CherryIpOutfitId,
  color: CherryIpColorId,
  isDark: boolean,
): string {
  const safeOutfit: CherryIpOutfitId = CHERRY_IP_SHAPES[outfit] ? outfit : 'sprout';
  const safeColor: CherryIpColorId = CHERRY_IP_COLORS[color] ? color : DEFAULT_CHERRY_IP_COLOR;
  const palette = resolveCherryIpPalette(safeColor, isDark);
  const rig = createCherryIpRig({
    outfit: safeOutfit,
    state: 'idle',
    numericSize: EXPORT_AVATAR_NUMERIC_SIZE,
    trackMouse: false,
    animated: false,
  });
  const frame = computeCherryIpFrame(rig, palette, true);
  const spiritTransform = formatSvgTransform(frame.spiritTransform);
  const extras = (frame.extra ?? []).map(renderExtraElement).join('');
  const blushes =
    frame.blushOpacity > 0
      ? `<ellipse cx="${num(frame.blushL.cx)}" cy="${num(frame.blushL.cy)}" rx="8.5" ry="4.8" fill="${escapeHtml(palette.blush)}" opacity="${num(frame.blushOpacity)}"/><ellipse cx="${num(frame.blushR.cx)}" cy="${num(frame.blushR.cy)}" rx="8.5" ry="4.8" fill="${escapeHtml(palette.blush)}" opacity="${num(frame.blushOpacity)}"/>`
      : '';
  const eyes =
    frame.eyeOpacity > 0
      ? `<path d="${escapeHtml(frame.eyeLPath)}" fill="${escapeHtml(palette.eye)}" opacity="${num(frame.eyeOpacity)}"/><path d="${escapeHtml(frame.eyeRPath)}" fill="${escapeHtml(palette.eye)}" opacity="${num(frame.eyeOpacity)}"/>`
      : '';
  return `<svg class="message-avatar-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${CHERRY_IP_VIEWBOX}" aria-hidden="true" focusable="false"><g${spiritTransform ? ` transform="${spiritTransform}"` : ''}>${extras}<path d="${escapeHtml(frame.bodyPath)}" fill="${escapeHtml(palette.body)}"/>${blushes}${eyes}</g></svg>`;
}

function renderExtraElement(spec: ExtraElementSpec): string {
  let shape: string;
  switch (spec.tag) {
    case 'path':
      shape = `<path d="${escapeHtml(spec.d)}"${styleAttrs(spec.style, true)}/>`;
      break;
    case 'rect':
      shape = `<rect x="${num(spec.x)}" y="${num(spec.y)}" width="${num(spec.width)}" height="${num(spec.height)}"${spec.rx !== undefined ? ` rx="${num(spec.rx)}"` : ''}${styleAttrs(spec.style, true)}/>`;
      break;
    case 'line':
      shape = `<line x1="${num(spec.x1)}" y1="${num(spec.y1)}" x2="${num(spec.x2)}" y2="${num(spec.y2)}"${styleAttrs(spec.style, false)}/>`;
      break;
    case 'circle':
      shape = `<circle cx="${num(spec.cx)}" cy="${num(spec.cy)}" r="${num(spec.r)}"${styleAttrs(spec.style, true)}/>`;
      break;
  }
  const formatted = formatSvgTransform(spec.transform);
  return formatted ? `<g transform="${formatted}">${shape}</g>` : shape;
}

function styleAttrs(style: ExtraElementStyle, includeFill: boolean): string {
  const attrs: string[] = [];
  if (includeFill) attrs.push(` fill="${escapeHtml(style.fill ?? 'none')}"`);
  if (style.stroke) attrs.push(` stroke="${escapeHtml(style.stroke)}"`);
  if (style.strokeWidth !== undefined) attrs.push(` stroke-width="${num(style.strokeWidth)}"`);
  if (style.strokeLinecap) attrs.push(` stroke-linecap="${escapeHtml(style.strokeLinecap)}"`);
  if (style.opacity !== undefined) attrs.push(` opacity="${num(style.opacity)}"`);
  return attrs.join('');
}

function formatSvgTransform(transform: CherryIpTransform | undefined): string {
  if (!transform) return '';
  const tx = transform.tx ?? 0;
  const ty = transform.ty ?? 0;
  const rotate = transform.rotate ?? 0;
  const pivotX = transform.pivotX ?? 0;
  const pivotY = transform.pivotY ?? 0;
  const sx = transform.sx ?? 1;
  const sy = transform.sy ?? 1;
  if (rotate === 0 && sx === 1 && sy === 1) {
    return tx !== 0 || ty !== 0 ? `translate(${num(tx)} ${num(ty)})` : '';
  }
  const parts: string[] = [];
  const preX = pivotX + tx;
  const preY = pivotY + ty;
  if (preX !== 0 || preY !== 0) parts.push(`translate(${num(preX)} ${num(preY)})`);
  if (rotate !== 0) parts.push(`rotate(${num(rotate)})`);
  if (sx !== 1 || sy !== 1) parts.push(`scale(${num(sx)} ${num(sy)})`);
  if (pivotX !== 0 || pivotY !== 0) parts.push(`translate(${num(-pivotX)} ${num(-pivotY)})`);
  return parts.join(' ');
}

function num(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0';
}
