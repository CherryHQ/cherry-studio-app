import { ImageFormat, Skia } from '@shopify/react-native-skia';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

import { isStaticDownloadedSvg } from '@/backend/services/file/formats/svg';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';

const DEFAULT_RASTER_ICON_SIZE = 128;
const PNG_IMAGE_FORMAT = ImageFormat?.PNG ?? 4;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function parsePositiveDimension(raw: string | null): number | null {
  if (!raw) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function prepareSvgXmlForCanvas(svgText: string, targetSize: number): string | null {
  try {
    const document = new DOMParser({
      onError: () => {
        throw new Error('Invalid SVG XML.');
      },
    }).parseFromString(svgText, 'application/xml');
    const root = document.documentElement;
    if (!root || root.tagName !== 'svg') return null;

    if (!root.getAttribute('viewBox')?.trim()) {
      const width = parsePositiveDimension(root.getAttribute('width')) ?? 64;
      const height = parsePositiveDimension(root.getAttribute('height')) ?? 64;
      root.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }
    // Pin explicit pixel dimensions so SkSVGDOM maps the viewBox across the full target canvas
    // even when the authored SVG declared width="64" height="64".
    root.setAttribute('width', String(targetSize));
    root.setAttribute('height', String(targetSize));
    return new XMLSerializer().serializeToString(document);
  } catch {
    return null;
  }
}

/**
 * Rasterizes a validated static `icon.svg` into a `128x128` PNG via offscreen Skia so packages
 * authored on Cherry Mobile render crisp icons on both Cherry Mobile and Cherry Studio Desktop
 * (which only accepts PNG, JPEG, or WebP magic bytes). Returns `null` when Skia JSI is unavailable
 * (such as headless Node unit tests).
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

  const resources: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(resource: T): T => {
    resources.push(resource);
    return resource;
  };

  try {
    const svg = Skia.SVG.MakeFromString(normalizedXml);
    if (!svg) return null;
    keep(svg);

    const surface = Skia.Surface.Make(size, size);
    if (!surface) return null;
    keep(surface);

    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color('transparent'));
    canvas.drawSvg(svg, size, size);
    surface.flush();

    const snapshot = keep(surface.makeImageSnapshot());
    const pngBytes = snapshot.encodeToBytes(PNG_IMAGE_FORMAT, 100);
    if (!pngBytes || pngBytes.byteLength === 0) return null;
    return imageMediaTypeFromHeader(pngBytes) === 'image/png' ? pngBytes : null;
  } catch {
    return null;
  } finally {
    for (let i = resources.length - 1; i >= 0; i--) {
      try {
        resources[i]?.dispose();
      } catch {
        // Ignore native JSI cleanup errors.
      }
    }
  }
}
