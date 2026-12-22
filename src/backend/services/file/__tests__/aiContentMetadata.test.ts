import { File } from 'expo-file-system';

import { AiContentLabelSchema } from '@/shared/data/types/aiContent';
import {
  aiContentMarkdownBody,
  readAiContentText,
  writeAiContentText,
} from '@/shared/utils/aiContentText';

import {
  completeFileAiContent,
  readFileAiContent,
  readSourceAiContent,
} from '../aiContentMetadata';
import { imageMetadata } from '../imageMetadata';

const mockFiles = new Map<string, Uint8Array>();
let mockId = 0;
jest.mock('uuid', () => ({ v7: () => `content-${++mockId}`, v4: () => 'unused' }));
jest.mock('expo-file-system', () => {
  const uri = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = uri(parts);
    }
  }
  return {
    Directory,
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    File: class {
      uri: string;
      constructor(...parts: (string | { uri: string })[]) {
        this.uri = uri(parts);
      }
      get size() {
        return mockFiles.get(this.uri)?.length ?? 0;
      }
      get exists() {
        return mockFiles.has(this.uri);
      }
      get parentDirectory() {
        return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/')));
      }
      create() {
        mockFiles.set(this.uri, new Uint8Array());
      }
      delete() {
        mockFiles.delete(this.uri);
      }
      async write(value: string) {
        mockFiles.set(this.uri, new TextEncoder().encode(value));
      }
      writeSync(value: string) {
        mockFiles.set(this.uri, new TextEncoder().encode(value));
      }
      async text() {
        return Buffer.from(mockFiles.get(this.uri)!).toString('utf8');
      }
      async bytes() {
        return mockFiles.get(this.uri)!.slice();
      }
      async copy(destination: { uri: string }) {
        mockFiles.set(destination.uri, mockFiles.get(this.uri)!.slice());
      }
      open() {
        const path = this.uri;
        return {
          offset: 0,
          readBytesSync(length: number) {
            const value = mockFiles.get(path)!.slice(this.offset, this.offset + length);
            this.offset += value.length;
            return value;
          },
          writeBytesSync(value: Uint8Array) {
            const previous = mockFiles.get(path)!;
            const output = new Uint8Array(Math.max(previous.length, this.offset + value.length));
            output.set(previous);
            output.set(value, this.offset);
            this.offset += value.length;
            mockFiles.set(path, output);
          },
          close() {},
        };
      }
    },
  };
});

const uri = 'file:///pending/report.md';
const label = AiContentLabelSchema.parse({
  Label: '1',
  ContentProducer: 'UpstreamExample',
  ProduceID: 'upstream-1',
  ReservedCode1: '',
  ContentPropagator: 'RelayExample',
  PropagateID: 'relay-1',
  ReservedCode2: '',
});
beforeEach(() => {
  mockFiles.clear();
  mockId = 0;
});

test.each([
  ['text/markdown', '\uFEFFBody\n', '\uFEFF---\nauthor: Cherry Studio\n---\nBody\n'],
  [
    'text/html',
    '<!DOCTYPE html><html><head></head><body>Body</body></html>',
    '<!DOCTYPE html><html><head><meta name="author" content="Cherry Studio"></head><body>Body</body></html>',
  ],
])(
  'AI generation adds an application-service label and author to %s and later copies retain them',
  async (mediaType, text, withAuthor) => {
    const file = new File(uri);
    file.writeSync(text);
    const metadata = await completeFileAiContent({ uri, mediaType, aiOperation: 'generate' });
    expect(metadata).toEqual({
      Label: '1',
      ContentProducer: 'CherryStudio',
      ProduceID: expect.stringMatching(/^content-/),
      ReservedCode1: '',
      ContentPropagator: 'CherryStudio',
      PropagateID: metadata?.ProduceID,
      ReservedCode2: '',
    });
    expect(readAiContentText(await file.text(), mediaType)).toEqual(metadata);
    expect(writeAiContentText(await file.text(), mediaType, null)).toBe(withAuthor);
    const completed = mockFiles.get(uri)!.slice();
    await expect(completeFileAiContent({ uri, mediaType })).resolves.toEqual(metadata);
    expect(mockFiles.get(uri)).toEqual(completed);
    expect([...mockFiles.keys()]).toEqual([uri]);
  },
);

test.each(['script', 'style'])(
  'labels HTML with a large inline %s and retains its content',
  async (tag) => {
    const text =
      '<!DOCTYPE html><html><head><' +
      tag +
      '>' +
      'x'.repeat(300 * 1024) +
      '</' +
      tag +
      '></head><body>原文 😀</body></html>';
    const file = new File(uri);
    file.writeSync(text);
    const metadata = await completeFileAiContent({
      uri,
      mediaType: 'text/html',
      aiOperation: 'generate',
    });
    expect(metadata).toMatchObject({ Label: '1', ContentProducer: 'CherryStudio' });
    expect(await readFileAiContent({ uri, mediaType: 'text/html' })).toEqual(metadata);
    expect(writeAiContentText(await file.text(), 'text/html', null)).toBe(
      text.replace('<head>', '<head><meta name="author" content="Cherry Studio">'),
    );

    const meta = writeAiContentText('<head></head>', 'text/html', label).match(/<meta[^>]+>/)![0];
    file.writeSync(text.replace('</head>', meta + '</head>'));
    expect(await readSourceAiContent({ uri, mediaType: 'text/html' })).toEqual(label);
  },
);

test.each([
  ['application/json', '{"data":1}\n'],
  ['text/plain', 'Plain text\n'],
  ['text/javascript', 'const value = 1;\n'],
])('AI generation leaves unsupported %s bytes unchanged', async (mediaType, text) => {
  new File(uri).writeSync(text);
  const original = mockFiles.get(uri)!.slice();
  await expect(
    completeFileAiContent({ uri, mediaType, aiOperation: 'generate' }),
  ).resolves.toBeNull();
  expect(mockFiles.get(uri)).toEqual(original);
  expect(mockId).toBe(0);
});

test.each([
  [
    'text/markdown',
    '---\nAIGC: model-authored\ntitle: Report\nauthor: Model\n---\nBody\n',
    '---\ntitle: Report\nauthor: Cherry Studio\n---\nBody\n',
  ],
  [
    'text/html',
    '<!DOCTYPE html><html><head><meta name="AIGC" content="not-json"><meta name="author" content="Model"></head><body>Body</body></html>',
    '<!DOCTYPE html><html><head><meta name="author" content="Cherry Studio"></head><body>Body</body></html>',
  ],
])(
  'a new AI %s output replaces untrusted declarations and author',
  async (mediaType, text, withAuthor) => {
    const file = new File(uri);
    file.writeSync(text);
    const metadata = await completeFileAiContent({ uri, mediaType, aiOperation: 'generate' });
    expect(metadata).toMatchObject({ Label: '1', ContentProducer: 'CherryStudio' });
    expect(readAiContentText(await file.text(), mediaType)).toEqual(metadata);
    expect(writeAiContentText(await file.text(), mediaType, null)).toBe(withAuthor);
  },
);

test('each AI edit replaces old production identity without changing its historical source', async () => {
  const originalUri = 'file:///managed/original.md';
  const original = new File(originalUri);
  original.writeSync(writeAiContentText('\uFEFFBody\n', 'text/markdown', label));
  const previous = await readFileAiContent({ uri: originalUri, mediaType: 'text/markdown' });
  const file = new File(uri);
  await original.copy(file);
  file.writeSync((await file.text()).replace('Body', 'Edited'));
  const metadata = await completeFileAiContent({
    uri,
    mediaType: 'text/markdown',
    aiContentLabel: previous,
    aiOperation: 'edit',
  });
  expect(metadata).toMatchObject({
    Label: '1',
    ContentProducer: 'CherryStudio',
    ContentPropagator: 'CherryStudio',
    PropagateID: metadata?.ProduceID,
    ReservedCode1: '',
    ReservedCode2: '',
  });
  expect(metadata?.ProduceID).not.toBe(previous?.ProduceID);
  expect(readAiContentText(await file.text(), 'text/markdown')).toEqual(metadata);
  expect(aiContentMarkdownBody(await file.text())).toBe('\uFEFFEdited\n');
  expect(await file.text()).toContain('author: Cherry Studio');
  file.writeSync((await file.text()).replace('Edited', 'Edited again'));
  const next = await completeFileAiContent({
    uri,
    mediaType: 'text/markdown',
    aiOperation: 'edit',
  });
  expect(next?.ProduceID).not.toBe(metadata?.ProduceID);
  expect(next?.PropagateID).toBe(next?.ProduceID);
  expect(readAiContentText(await original.text(), 'text/markdown')).toEqual(label);
  expect((await original.text()).endsWith('Body\n')).toBe(true);
  expect([...mockFiles.keys()]).toEqual([originalUri, uri]);
});

test('an AI edit of an iOS Markdown file replaces its old label and keeps the user author', async () => {
  const file = new File(uri);
  file.writeSync(writeAiContentText('---\nauthor: 张三\n---\nEdited\n', 'text/markdown', label));
  const metadata = await completeFileAiContent({
    uri,
    mediaType: 'text/x-markdown',
    aiOperation: 'edit',
  });
  expect(metadata).toMatchObject({ ContentProducer: 'CherryStudio' });
  expect(readAiContentText(await file.text(), 'text/x-markdown')).toEqual(metadata);
  expect(await file.text()).toContain('author: 张三');
  expect(await file.text()).not.toContain('Cherry Studio');
});

test('copies and mechanical transformations retain independently supplied producer and propagator fields', async () => {
  new File(uri).writeSync(
    writeAiContentText('---\nauthor: Original\n---\nOriginal\n', 'text/markdown', label),
  );
  const metadata = await readFileAiContent({ uri, mediaType: 'text/markdown' });
  expect(await readSourceAiContent({ uri, mediaType: 'text/markdown' })).toEqual(metadata);
  const original = mockFiles.get(uri)!.slice();
  await expect(
    completeFileAiContent({ uri, mediaType: 'text/markdown', aiContentLabel: metadata }),
  ).resolves.toEqual(label);
  expect(mockFiles.get(uri)).toEqual(original);
  const htmlUri = 'file:///pending/copy.html';
  new File(htmlUri).writeSync('<!DOCTYPE html><html><head></head><body>Original</body></html>');
  const derived = await completeFileAiContent({
    uri: htmlUri,
    mediaType: 'text/html',
    aiContentLabel: metadata,
  });
  expect(derived).toEqual(label);
  expect(readAiContentText(await new File(htmlUri).text(), 'text/html')).toEqual(label);
  expect(await new File(htmlUri).text()).not.toContain('name="author"');
});

test.each(['1', '2', '3'] as const)(
  'original model-image responses preserve upstream confidence and bytes (Label=%s)',
  async (confidence) => {
    const raw = new Uint8Array(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const upstreamLabel = { ...label, Label: confidence };
    const bytes = new Uint8Array(
      Buffer.concat(
        imageMetadata(
          { size: raw.length, read: (offset, length) => raw.slice(offset, offset + length) },
          'image/png',
          upstreamLabel,
        ).parts.map((part) =>
          part instanceof Uint8Array ? part : raw.slice(part.offset, part.offset + part.length),
        ),
      ),
    );
    const imageUri = 'file:///pending/image.png';
    mockFiles.set(imageUri, bytes);
    const metadata = await completeFileAiContent({
      uri: imageUri,
      mediaType: 'image/png',
      aiOperation: 'generate',
    });
    expect(metadata).toEqual(upstreamLabel);
    expect(mockFiles.get(imageUri)).toEqual(bytes);
    expect([...mockFiles.keys()]).toEqual([imageUri]);
  },
);

test.each(['generate', 'edit'] as const)(
  'a new %s image with explicit source metadata receives a fresh application declaration',
  async (aiOperation) => {
    const raw = new Uint8Array(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const source = {
      size: raw.length,
      read: (offset: number, length: number) => raw.slice(offset, offset + length),
    };
    const bytes = Buffer.concat(
      imageMetadata(source, 'image/png', label).parts.map((part) =>
        part instanceof Uint8Array ? part : raw.slice(part.offset, part.offset + part.length),
      ),
    );
    const imageUri = 'file:///pending/image.png';
    mockFiles.set(imageUri, new Uint8Array(bytes));
    const metadata = await completeFileAiContent({
      uri: imageUri,
      mediaType: 'image/png',
      aiOperation,
      aiContentLabel: null,
    });
    expect(metadata).toMatchObject({
      Label: '1',
      ContentProducer: 'CherryStudio',
      ContentPropagator: 'CherryStudio',
      PropagateID: metadata?.ProduceID,
    });
    expect(metadata?.ProduceID).not.toBe(label.ProduceID);
    expect(await readFileAiContent({ uri: imageUri, mediaType: 'image/png' })).toEqual(metadata);
    expect([...mockFiles.keys()]).toEqual([imageUri]);
  },
);

test('an original model image without upstream metadata receives an application declaration', async () => {
  const raw = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
      'base64',
    ),
  );
  const imageUri = 'file:///pending/image.png';
  mockFiles.set(imageUri, raw);
  const metadata = await completeFileAiContent({
    uri: imageUri,
    mediaType: 'image/png',
    aiOperation: 'generate',
  });
  expect(metadata).toMatchObject({ Label: '1', ContentProducer: 'CherryStudio' });
  expect(await readFileAiContent({ uri: imageUri, mediaType: 'image/png' })).toEqual(metadata);
});

test('an original model image with non-conforming vendor AIGC replaces it without throwing ZodError', async () => {
  const raw = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
      'base64',
    ),
  );
  const { strToU8, crc32 } = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c;
    }
    return {
      strToU8: (s: string) => new TextEncoder().encode(s),
      crc32: (buf: Uint8Array) => {
        let crc = 0xffffffff;
        for (const b of buf) crc = table[(crc ^ b) & 0xff]! ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
      },
    };
  })();
  const textPayload = strToU8(
    'AIGC\0' + JSON.stringify({ Label: '1', ContentProducer: 'Vendor AI', ExtraVendorField: true }),
  );
  const chunkBuf = Buffer.alloc(textPayload.length + 12);
  chunkBuf.writeUInt32BE(textPayload.length, 0);
  chunkBuf.set(strToU8('tEXt'), 4);
  chunkBuf.set(textPayload, 8);
  chunkBuf.writeUInt32BE(
    crc32(chunkBuf.subarray(4, 8 + textPayload.length)),
    8 + textPayload.length,
  );
  const imageUri = 'file:///pending/vendor-aigc.png';
  mockFiles.set(
    imageUri,
    new Uint8Array(Buffer.concat([raw.slice(0, -12), chunkBuf, raw.slice(-12)])),
  );
  const metadata = await completeFileAiContent({
    uri: imageUri,
    mediaType: 'image/png',
    aiOperation: 'generate',
  });
  expect(metadata).toMatchObject({ Label: '1', ContentProducer: 'CherryStudio' });
  expect(await readFileAiContent({ uri: imageUri, mediaType: 'image/png' })).toEqual(metadata);
  const writtenBytes = Buffer.from(mockFiles.get(imageUri)!);
  expect(writtenBytes.toString('latin1')).not.toContain('Vendor AI');
  expect(writtenBytes.toString('latin1')).not.toContain('ExtraVendorField');
  expect(writtenBytes.toString('ascii')).not.toContain('tEXt');
  expect(writtenBytes.toString('ascii')).toContain('iTXt');
});

test('conflicting valid upstream AIGC metadata in an original model image still rejects', async () => {
  const raw = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
      'base64',
    ),
  );
  const withXmp = Buffer.concat(
    imageMetadata(
      { size: raw.length, read: (offset, length) => raw.slice(offset, offset + length) },
      'image/png',
      label,
    ).parts.map((part) =>
      part instanceof Uint8Array ? part : raw.slice(part.offset, part.offset + part.length),
    ),
  );
  const otherLabel = { ...label, ProduceID: 'upstream-2' };
  const textPayload = new TextEncoder().encode('AIGC\0' + JSON.stringify({ AIGC: otherLabel }));
  const chunkBuf = Buffer.alloc(textPayload.length + 12);
  chunkBuf.writeUInt32BE(textPayload.length, 0);
  chunkBuf.write('tEXt', 4, 'ascii');
  chunkBuf.set(textPayload, 8);
  const imageUri = 'file:///pending/conflicting-aigc.png';
  mockFiles.set(
    imageUri,
    new Uint8Array(Buffer.concat([withXmp.slice(0, -12), chunkBuf, withXmp.slice(-12)])),
  );
  await expect(
    completeFileAiContent({
      uri: imageUri,
      mediaType: 'image/png',
      aiOperation: 'generate',
    }),
  ).rejects.toThrow('Conflicting image AIGC metadata');
});

test('unlabeled conversions do not receive a fabricated producer', async () => {
  new File(uri).writeSync('<main>Converted</main>');
  const metadata = null;
  await expect(
    completeFileAiContent({ uri, mediaType: 'text/html', aiContentLabel: metadata }),
  ).resolves.toEqual(metadata);
  expect(await new File(uri).text()).toBe('<main>Converted</main>');
});

test('verifies text metadata in memory without synchronous handles or staging files', async () => {
  const file = new File(uri);
  file.writeSync('Body\n');
  const openSpy = jest.spyOn(File.prototype, 'open');
  try {
    const metadata = await completeFileAiContent({
      uri,
      mediaType: 'text/markdown',
      aiOperation: 'generate',
      aiContentLabel: null,
    });
    expect(metadata).not.toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect([...mockFiles.keys()].some((path) => path.endsWith('.metadata'))).toBe(false);
    expect(await readFileAiContent({ uri, mediaType: 'text/markdown' })).toEqual(metadata);
  } finally {
    openSpy.mockRestore();
  }
});

test('unknown ordinary text is unchanged and a cancelled write never replaces pending content', async () => {
  new File(uri).writeSync('Ordinary user text\n');
  await expect(completeFileAiContent({ uri, mediaType: 'text/markdown' })).resolves.toBeNull();
  const controller = new AbortController();
  controller.abort();
  await expect(
    completeFileAiContent(
      { uri, mediaType: 'text/markdown', aiOperation: 'edit' },
      controller.signal,
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(await new File(uri).text()).toBe('Ordinary user text\n');
});
