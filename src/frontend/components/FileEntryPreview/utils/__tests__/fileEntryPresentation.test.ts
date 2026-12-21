import {
  canPreviewDocument,
  fileEntryExtensionLabel,
  fileEntryPreviewKind,
} from '../fileEntryPresentation';

describe('fileEntryPreviewKind', () => {
  it.each([
    ['image/png', 'image'],
    ['audio/mpeg', 'audio'],
    ['AUDIO/MP4; codecs=mp4a', 'audio'],
    ['application/pdf', 'document'],
    ['application/rtf', 'document'],
    ['Text/Rtf; charset=utf-8', 'document'],
    ['text/markdown', 'markdown'],
    ['text/x-markdown', 'markdown'],
    ['application/zip', 'document'],
    ['text/html', 'html'],
    ['text/plain', 'text'],
    ['text/tab-separated-values', 'text'],
    ['application/json', 'text'],
    ['application/xml', 'text'],
    ['application/yaml', 'text'],
    ['application/x-yaml', 'text'],
  ])('classifies %s as %s', (mediaType, kind) => {
    expect(fileEntryPreviewKind({ mediaType })).toBe(kind);
  });

  it.each(['video/quicktime'])('leaves %s a document until something previews it', (mediaType) => {
    expect(fileEntryPreviewKind({ mediaType })).toBe('document');
  });

  it('ignores media type parameters and casing', () => {
    expect(fileEntryPreviewKind({ mediaType: 'Text/Plain; charset=utf-8' })).toBe('text');
    expect(fileEntryPreviewKind({ mediaType: 'APPLICATION/PDF' })).toBe('document');
  });
});

describe('canPreviewDocument', () => {
  it.each([
    'application/pdf',
    'application/rtf',
    'TEXT/RTF; charset=utf-8',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'APPLICATION/VND.OPENXMLFORMATS-OFFICEDOCUMENT.SPREADSHEETML.SHEET; charset=binary',
  ])('opens %s in the app', (mediaType) => {
    expect(canPreviewDocument({ filename: 'file', mediaType })).toBe(true);
  });

  it.each(['application/msword', 'application/vnd.ms-excel', 'application/zip', 'image/png'])(
    'leaves %s to the system',
    (mediaType) => {
      expect(canPreviewDocument({ filename: 'file', mediaType })).toBe(false);
    },
  );
});

describe('fileEntryExtensionLabel', () => {
  it('preserves the full MINIAPP extension label without truncating to MINIA', () => {
    expect(fileEntryExtensionLabel({ filename: 'sky-raiders.miniapp' })).toBe('MINIAPP');
  });

  it('keeps the 5-character cap for other extensions', () => {
    expect(fileEntryExtensionLabel({ filename: 'archive.markdown' })).toBe('MARKD');
  });
});
