import { ImageFormat, Skia } from '@shopify/react-native-skia';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

import { isStaticDownloadedSvg } from '@/backend/services/file/formats/svg';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';

const DEFAULT_RASTER_ICON_SIZE = 128;
const PNG_IMAGE_FORMAT = ImageFormat?.PNG ?? 4;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function parsePositivePx(raw: string | null): number {
  const match = raw ? /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw) : null;
  const parsed = match ? Number(match[1]) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 64;
}

function prepareSvgXmlForCanvas(svgText: string, targetSize: number): string | null {
  try {
    const doc = new DOMParser({
      onError: () => {
        throw new Error('Invalid SVG XML.');
      },
    }).parseFromString(svgText, 'application/xml');
    const root = doc.documentElement;
    if (!root || root.tagName !== 'svg') return null;

    if (!root.getAttribute('viewBox')?.trim()) {
      const w = parsePositivePx(root.getAttribute('width'));
      const h = parsePositivePx(root.getAttribute('height'));
      root.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    root.setAttribute('width', String(targetSize));
    root.setAttribute('height', String(targetSize));
    return new XMLSerializer().serializeToString(doc);
  } catch {
    return null;
  }
}

/**
 * Rasterizes a validated static `icon.svg` into a `128x128` PNG via offscreen Skia so packages
 * authored on Cherry Mobile also satisfy Cherry Studio Desktop's raster icon magic-byte check.
 * Returns `null` when Skia JSI is unavailable (such as headless Node unit tests).
 */
export function rasterizeMiniAppSvgIconToPng(
  svgBytes: Uint8Array,
  size = DEFAULT_RASTER_ICON_SIZE,
): Uint8Array | null {
  if (!isStaticDownloadedSvg(svgBytes)) return null;
  if (
    typeof Skia?.SVG?.MakeFromString !== 'function' ||
    typeof Skia?.Surface?.Make !== 'function'
  ) {
    return null;
  }

  let normalizedXml: string | null;
  try {
    normalizedXml = prepareSvgXmlForCanvas(utf8Decoder.decode(svgBytes), size);
  } catch {
    return null;
  }
  if (!normalizedXml) return null;

  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(item: T): T => (disposables.push(item), item);

  try {
    const svg = Skia.SVG.MakeFromString(normalizedXml);
    const surface = svg ? Skia.Surface.Make(size, size) : null;
    if (!svg || !surface) {
      svg?.dispose();
      return null;
    }
    track(svg);
    track(surface);

    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color('transparent'));
    canvas.drawSvg(svg, size, size);
    surface.flush();

    const pngBytes = track(surface.makeImageSnapshot()).encodeToBytes(PNG_IMAGE_FORMAT, 100);
    return pngBytes && imageMediaTypeFromHeader(pngBytes) === 'image/png' ? pngBytes : null;
  } catch {
    return null;
  } finally {
    for (let i = disposables.length - 1; i >= 0; i--) {
      try {
        disposables[i]?.dispose();
      } catch {
        // Ignore native JSI cleanup errors.
      }
    }
  }
}
