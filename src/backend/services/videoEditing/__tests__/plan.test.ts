import type { VideoComposition } from '@/shared/data/types/videoEditing';

import { checkOutput, prepareComposition } from '../plan';

const fileId = '11111111-1111-4111-8111-111111111111';
const clip = {
  id: '22222222-2222-4222-8222-222222222222',
  fileId,
  inMs: 0,
  outMs: 6000,
  muted: false,
};
const input: VideoComposition = {
  clips: [
    clip,
    { ...clip, id: '33333333-3333-4333-8333-333333333333', inMs: 1000, outMs: 5000, muted: true },
    { ...clip, id: '44444444-4444-4444-8444-444444444444' },
  ],
  fit: 'contain',
  ratio: '9:16',
  resolution: '1080p',
};
const video = {
  uri: 'file:///internal/movie.mp4',
  info: {
    fileId,
    filename: 'movie.mp4',
    size: 6000,
    durationMs: 6000,
    width: 1280,
    height: 720,
    hasAudio: true,
  },
};

test('probes once, keeps repeated cuts in order and computes 16s from three 6s shots', async () => {
  const resolve = jest.fn(async () => video);
  const plan = await prepareComposition(input, resolve, 32000);
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(plan.review).toEqual({
    durationMs: 16000,
    hasAudio: true,
    estimatedBytes: 16000,
    availableBytes: 32000,
  });
  expect(plan.job).toMatchObject({ width: 1080, height: 1920, fit: 'contain' });
  expect(plan.job.clips.map(({ inMs, outMs, muted }) => [inMs, outMs, muted])).toEqual([
    [0, 6000, false],
    [1000, 5000, true],
    [0, 6000, false],
  ]);
  expect(plan.job.clips[0]).not.toHaveProperty('fileId');
  const output = { width: 1080, height: 1920, duration: 16.02, hasAudio: 1 };
  expect(() => checkOutput(plan, output)).not.toThrow();
  for (const difference of [{ height: 1080 }, { duration: 18 }, { hasAudio: 0 }]) {
    expect(() => checkOutput(plan, { ...output, ...difference })).toThrow('render');
  }
});

test('muting all clips removes the audio track, including on a square crop', async () => {
  const plan = await prepareComposition(
    { ...input, clips: [{ ...clip, muted: true }], ratio: '1:1', resolution: '720p', fit: 'cover' },
    async () => video,
    null,
  );
  expect(plan.review.hasAudio).toBe(false);
  expect(plan.job).toMatchObject({ width: 720, height: 720, fit: 'cover' });
});

test('rejects empty, repeated, injected and stale ranges even after a valid review', async () => {
  for (const clips of [
    [],
    [clip, clip],
    [{ ...clip, uri: 'https://example.org' }],
    [{ ...clip, outMs: 6001 }],
    [{ ...clip, inMs: 6000 }],
  ]) {
    await expect(prepareComposition({ ...input, clips }, async () => video, null)).rejects.toThrow(
      'range',
    );
  }
});
