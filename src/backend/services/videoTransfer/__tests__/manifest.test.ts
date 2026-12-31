import type { VideoTransfer } from '@/shared/contracts/videoTransfer';
import type { Creation } from '@/shared/data/types/creation';

import { describeTransfer } from '../manifest';

const source = '11111111-1111-4111-8111-111111111111';
const reference = '22222222-2222-4222-8222-222222222222';
const clip = { fileId: source, inMs: 1500, outMs: 4200, muted: true };
const input: VideoTransfer = {
  originals: false,
  references: false,
  prompts: false,
  composition: {
    ratio: '9:16',
    resolution: '1080p',
    fit: 'cover',
    clips: [
      { ...clip, id: '33333333-3333-4333-8333-333333333333' },
      { ...clip, id: '44444444-4444-4444-8444-444444444444', inMs: 0, muted: false },
    ],
  },
};
const receipt: Creation = {
  id: 'generation',
  modelId: 'private-model',
  providerId: 'private-provider',
  kind: 'video',
  files: { input: [reference], output: [source] },
  prompt: 'Morning fog',
  createdAt: '',
  updatedAt: '',
  orderKey: 'a',
};
const read = async (id: string) => ({
  id,
  filename: 'private-prompt.mp4',
  mediaType: id === reference ? 'image/jpeg' : 'video/mp4',
  size: 420,
  updatedAt: 1,
});

test('the default edit list discloses no filenames, identifiers, text or media', async () => {
  const find = jest.fn();
  const review = await describeTransfer(input, read, find);
  expect(find).not.toHaveBeenCalled();
  expect(review.members).toEqual([]);
  expect(JSON.parse(review.json)).toEqual({
    version: 1,
    canvas: { ratio: '9:16', resolution: '1080p', fit: 'cover' },
    sources: [{ name: 'source-001.mp4', included: false }],
    sequence: [
      { source: 'source-001.mp4', inMs: 1500, outMs: 4200, muted: true },
      { source: 'source-001.mp4', inMs: 0, outMs: 4200, muted: false },
    ],
  });
});

test('includes each media file once and discloses only explicitly requested fields', async () => {
  const review = await describeTransfer(
    { ...input, originals: true, references: true, prompts: true },
    read,
    async () => receipt,
  );
  expect(review.members.map((item) => item.name)).toEqual(['source-001.mp4', 'reference-002.jpg']);
  expect(JSON.parse(review.json).sources).toEqual([
    {
      name: 'source-001.mp4',
      included: true,
      prompt: receipt.prompt,
      references: ['reference-002.jpg'],
    },
  ]);
  expect(review.json).not.toContain('private');
  expect(review.json).not.toContain(source);
  expect(review.json).not.toContain(reference);
});

test.each([
  'file:///private/film',
  'https://example.org/a?signature=abc',
  'Bearer fake-secret',
  'api_key: sample',
])('omits a sensitive prompt even with opt-in (%s)', async (prompt) => {
  const review = await describeTransfer({ ...input, prompts: true }, read, async () => ({
    ...receipt,
    prompt,
  }));
  expect(review.omittedPrompts).toBe(1);
  expect(review.json).not.toContain(prompt);
  expect(review.members).toEqual([]);
});

test('ignores an unrelated receipt and never adds a selected source through reference consent alone', async () => {
  const request = { ...input, references: true };
  for (const files of [
    { input: [reference], output: ['different'] },
    { input: [source], output: [source] },
  ]) {
    const review = await describeTransfer(request, read, async () => ({ ...receipt, files }));
    expect(review.members).toEqual([]);
  }
});
