import { DOMParser } from '@xmldom/xmldom';

import { extractZipEntries, readZipDirectory } from '@/backend/utils/zipReader';
import { resolveDocumentImportMediaType } from '@/shared/utils/documentFileTypes';

import { decodeManagedUtf8 } from './utf8Text';

const CONTENT_TYPES_ENTRY = '[Content_Types].xml';
const CONTENT_TYPES_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/content-types';
const MAX_CONTENT_TYPES_BYTES = 128 * 1024;
const MAX_ENTRY_NAME_BYTES = 512;
const OFFICE_DOWNLOAD_FORMATS = [
  { extension: 'docx', partName: 'word/document.xml' },
  { extension: 'xlsx', partName: 'xl/workbook.xml' },
].map(({ extension, partName }) => ({
  extension,
  partName,
  mediaType: resolveDocumentImportMediaType(`file.${extension}`),
}));

export const OFFICE_DOWNLOAD_MEDIA_TYPES = OFFICE_DOWNLOAD_FORMATS.map(
  ({ mediaType }) => mediaType,
);

/** Identifies an OOXML file from its package declaration and main part. */
export async function detectOfficeDownloadFormat(bytes: Uint8Array, signal: AbortSignal) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return undefined;

  const invalid = () => new Error('Invalid Office download package.');
  const source = {
    size: bytes.byteLength,
    read: (offset: number, length: number) => bytes.subarray(offset, offset + length),
  };
  const zipOptions = {
    invalid,
    maxNameBytes: MAX_ENTRY_NAME_BYTES,
    decodeName: (name: Uint8Array) => decodeManagedUtf8(name, MAX_ENTRY_NAME_BYTES).text,
  };
  try {
    const { entries, start } = readZipDirectory(source, {
      ...zipOptions,
      allowDirectories: true,
      maxRecords: 2048,
      maxExpandedBytes: 32 * 1024 * 1024,
      tooLarge: invalid,
      checkRecord: ({ path }) => {
        if (
          path.includes('\\') ||
          path.split('/').some((part) => !part || part === '.' || part === '..')
        )
          throw invalid();
        if (/(?:^|\/)vbaProject\.bin$/i.test(path)) throw invalid();
      },
    });
    const manifest = entries.find(({ name }) => name === CONTENT_TYPES_ENTRY);
    if (!manifest || manifest.size > MAX_CONTENT_TYPES_BYTES) return undefined;

    const xml = new Uint8Array(manifest.size);
    let written = 0;
    await extractZipEntries(
      source,
      { start, entries: [manifest] },
      {
        ...zipOptions,
        signal,
        verifyCrc: true,
        open: () => ({
          write(chunk) {
            xml.set(chunk, written);
            written += chunk.byteLength;
          },
        }),
      },
    );

    const text = decodeManagedUtf8(xml, MAX_CONTENT_TYPES_BYTES).text;
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) return undefined;
    const document = new DOMParser({
      onError: () => {
        throw invalid();
      },
    }).parseFromString(text, 'application/xml');
    const root = document.documentElement;
    if (root?.namespaceURI !== CONTENT_TYPES_NAMESPACE || root.localName !== 'Types')
      return undefined;
    const declarations = Array.from(
      root.getElementsByTagNameNS(CONTENT_TYPES_NAMESPACE, 'Override'),
    );
    const formats = OFFICE_DOWNLOAD_FORMATS.filter(({ partName, mediaType }) => {
      const declared = declarations.filter(
        (entry) => entry.getAttribute('PartName') === `/${partName}`,
      );
      return (
        declared.length === 1 &&
        declared[0].getAttribute('ContentType') === `${mediaType}.main+xml` &&
        entries.some(({ name, size }) => name === partName && size > 0)
      );
    });
    if (formats.length !== 1) return undefined;
    const { extension, mediaType } = formats[0];
    return { extension, mediaType };
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}
