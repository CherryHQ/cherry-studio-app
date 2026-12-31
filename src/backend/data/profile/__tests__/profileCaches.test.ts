import { resetProfileCaches, resetStorageGenerationCaches } from '../profileCaches';

const mockDirectories = new Set<string>();
const mockFiles = new Set<string>();

jest.mock('expo-file-system', () => {
  class Directory {
    readonly name: string;
    constructor(root: unknown, name: string) {
      if (root !== cache) throw new Error('Unexpected cleanup outside cache');
      this.name = name;
    }
    get exists() {
      return mockDirectories.has(this.name);
    }
    delete() {
      mockDirectories.delete(this.name);
    }
  }
  const cache = {
    list: () => [
      ...Array.from(mockDirectories, (name) => new Directory(cache, name)),
      ...Array.from(mockFiles, (name) => ({ name, delete: () => mockFiles.delete(name) })),
    ],
  };
  return { Directory, Paths: { cache } };
});

const id = '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60';
const unrelated = ['keep-unrelated', 'app-updates', 'ssh'];
const profileOnly = [
  'ModelImages',
  'ImageEdits',
  'RemoteAgentAvatars',
  'FilePreviews',
  'SshTransfers',
  'SshPreviews',
  'TextExports',
  'backups',
  `backup-schema-${id}`,
  `deepseek-import-${id}`,
  `conversation-import-${id}`,
];
const derived = [
  'mcp-tool-catalog',
  'DeepseekFiles',
  'FileExports',
  'DocumentExport',
  'WecomFiles',
];

beforeEach(() => {
  mockDirectories.clear();
  mockFiles.clear();
  for (const name of [...unrelated, ...profileOnly, ...derived]) mockDirectories.add(name);
});

test('clears only owned directories and exact temporary names when the profile changes', () => {
  const otherId = 'fab59f9c-d5b1-4ebc-be2a-395060b21f8b';
  const keepFiles = [
    `deepseek-import-${otherId}`,
    `deepseek-speech-${id}.wav.bak`,
    `deepseek-asr-${id}.mp3`,
    `other-deepseek-asr-${id}.wav`,
    `deepseek-asr-${'a'.repeat(36)}.wav`,
    'deepseek-speech-recording.wav',
    'mili-speech-recording.wav',
    'speech-playback-recording.wav',
    `unregistered-speech-${id}.wav`,
    `workspace-jit-v1-${'a'.repeat(64)}.bak`,
  ];
  const keepDirectories = [
    ...unrelated,
    'deepseek-import-documents',
    'conversation-import-documents',
    `deepseek-import-${id}-copy`,
    `deepseek-import-${'-'.repeat(36)}`,
    `deepseek-asr-${otherId}.wav`,
  ];
  for (const name of keepDirectories) mockDirectories.add(name);
  for (const name of keepFiles) mockFiles.add(name);
  mockFiles.add('mcp-00000000-0000-0000-0000-000000000001');
  mockFiles.add(`deepseek-asr-${id}.wav`);
  mockFiles.add(`deepseek-speech-${id.toUpperCase()}.wav`);
  mockFiles.add(`mili-speech-${id}.wav`);
  mockFiles.add(`speech-playback-${id}.wav`);
  mockFiles.add(`chibi-speech-${id}.wav`);
  mockFiles.add(`kitten-speech-${id}.wav`);

  mockFiles.add(`workspace-jit-v1-${'a'.repeat(64)}`);
  resetProfileCaches();

  expect(mockDirectories).toEqual(new Set(keepDirectories));
  expect(mockFiles).toEqual(new Set(keepFiles));
});

test('resets generation-derived results without sweeping backup work or unrelated caches', () => {
  mockFiles.add(`deepseek-speech-${id}.wav`);

  resetStorageGenerationCaches();

  expect(mockDirectories).toEqual(new Set([...unrelated, ...profileOnly]));
  expect(mockFiles).toEqual(new Set([`deepseek-speech-${id}.wav`]));
});
