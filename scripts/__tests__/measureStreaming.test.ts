import { measureStreamingFrames, sampleStreamingFrame } from '../measureStreaming';

function replay() {
  const frames: Parameters<typeof measureStreamingFrames>[0] = [undefined];
  for (let run = 0; run < 6; run++) {
    for (let step = 0; step < 100; step++) {
      frames.push({
        kind: run % 2 === 0 ? 'prose' : 'mixed',
        width: step < 30 ? 88 : step < 80 ? 90 + step - 30 : 176,
        rows: step < 2 ? [0, 0] : [5000, 0],
      });
    }
  }
  frames.push(undefined);
  const times = frames.map((_, i) => i * 40);
  return { frames, times };
}

test('measures first visible ink, subsequent blanks and vertical movement separately', () => {
  const { frames, times } = replay();
  frames[10]!.rows = [0, 0];
  frames[11]!.rows = [0, 5000];
  const runs = measureStreamingFrames(frames, times);
  expect(runs[0]).toEqual({
    kind: 'prose',
    frames: 100,
    firstMs: 80,
    lateContent: false,
    blankFrames: 1,
    unstableFrames: 1,
  });
  expect(runs[1]).toMatchObject({ kind: 'mixed', firstMs: 80, blankFrames: 0, unstableFrames: 0 });
});

test('flags a document that stays blank until finalization', () => {
  const { frames, times } = replay();
  for (let i = 1; i <= 80; i++) frames[i]!.rows = [0, 0];
  expect(measureStreamingFrames(frames, times)[0]).toMatchObject({
    lateContent: true,
    firstMs: 3200,
  });
});

test('rejects a missing streaming interval and a truncated recording', () => {
  const { frames, times } = replay();
  expect(() => measureStreamingFrames(frames.slice(1), times.slice(1))).toThrow();
  frames.splice(31, 50);
  times.splice(31, 50);
  const results = measureStreamingFrames(frames, times);
  expect(results[0]).toMatchObject({ incomplete: true, streamingFrames: 0 });
  expect(results[1]).toMatchObject({ kind: 'mixed', firstMs: 80 });
  times[5] = Number.NaN;
  expect(() => measureStreamingFrames(frames, times)).toThrow();
});

test('reads only the body below a full stripe and ignores isolated colored text', () => {
  const rgb = Buffer.alloc(192 * 384 * 3, 255);
  const line = 110 * 192 * 3;
  rgb.fill(0, line - 192 * 3, line);
  rgb.fill(Buffer.from([255, 0, 255]), line, line + 36);
  expect(sampleStreamingFrame(rgb)).toBeUndefined();
  rgb.fill(Buffer.from([255, 0, 255]), line, line + 88 * 3);
  const sample = sampleStreamingFrame(rgb);
  expect(sample?.kind).toBe('mixed');
  expect(sample?.width).toBe(88);
  expect(sample?.rows.every((value) => value === 0)).toBe(true);
});
