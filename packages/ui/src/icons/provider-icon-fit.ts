import { GENERAL_ICONS } from '../icons-webp/general';
import { MODEL_ICONS } from '../icons-webp/models';
import { PROVIDER_ICONS } from '../icons-webp/providers';
import type { BrandIconSource, IconSource } from './types';
// Provider WebPs are cropped to their visible bounds during generation. This
// shared inset restores breathing room after that asset-level normalization.
const PROVIDER_BRAND_ICON_SCALE = 0.8125;
// Keep a square mark inside the circle, including its corner details.
const CIRCULAR_PROVIDER_BRAND_ICON_SCALE = 0.7;

const FULL_FRAME_PROVIDER_IDS = [
  '3min-top',
  'abacus',
  'aihubmix',
  'aionlabs',
  'anthropic',
  'aws-bedrock',
  'cherry',
  'cherryin',
  'coze',
  'felo',
  'groq',
  'higress',
  'lmstudio',
  'mcpso',
  'minimax-agent',
  'netease-youdao',
  'paddleocr',
  'radeon-cloud',
  'tesseract-js',
  'zero-one',
] as const;

let fullFrameProviderIcons: Set<IconSource> | undefined;
let providerCanvasScales: Map<IconSource, number> | undefined;

// Key by the resolved asset pair: aliases and model-to-provider fallbacks must
// use the layout of the image actually displayed, not the configured provider.
function getFullFrameProviderIcons(): Set<IconSource> {
  if (!fullFrameProviderIcons) {
    fullFrameProviderIcons = new Set(FULL_FRAME_PROVIDER_IDS.map((id) => PROVIDER_ICONS[id]));
  }
  return fullFrameProviderIcons;
}

// These provider fallbacks use untrimmed general/model canvases. Compensate
// their existing 72px canvas at display time without changing the image files.
function getProviderCanvasScales(): Map<IconSource, number> {
  if (!providerCanvasScales) {
    providerCanvasScales = new Map<IconSource, number>([
      [GENERAL_ICONS['open-code'], 72 / 46],
      [MODEL_ICONS.mimo, 72 / 48],
    ]);
  }
  return providerCanvasScales;
}

/** Decorate the resolved asset, preserving lazy loading and alias identity. */
export function fitProviderIcon(icon: IconSource): BrandIconSource {
  if (getFullFrameProviderIcons().has(icon)) return icon;
  const scale = getProviderCanvasScales().get(icon) ?? 1;
  return {
    ...icon,
    fit: {
      rounded: PROVIDER_BRAND_ICON_SCALE * scale,
      circle: CIRCULAR_PROVIDER_BRAND_ICON_SCALE * scale,
    },
  };
}
