import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// Normalize portrait captures to the same grid. Sample a fixed band of the
// visible head while the answer grows off screen in the Streaming story.
const WIDTH = 192;
const HEIGHT = 384;
const FRAME_BYTES = WIDTH * HEIGHT * 3;

type Sample = { kind: 'prose' | 'mixed'; width: number; rows: number[] };

export function sampleStreamingFrame(rgb: Buffer): Sample | undefined {
  for (let y = 0; y < HEIGHT / 2; y++) {
    let cyan = 0;
    let magenta = 0;
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      if (rgb[i + 2] < 180) continue;
      if (rgb[i] < 80 && rgb[i + 1] > 180) cyan++;
      if (rgb[i] > 180 && rgb[i + 1] < 80) magenta++;
    }
    const width = Math.max(cyan, magenta);
    if (width < 70) continue;
    const rows = [];
    for (let j = y + 6; j < y + 150; j++) {
      let ink = 0;
      for (let x = 10; x < WIDTH - 10; x++) {
        const i = (j * WIDTH + x) * 3;
        ink += Math.max(0, 220 - rgb[i + 1]);
      }
      rows.push(ink);
    }
    return { kind: cyan > magenta ? 'prose' : 'mixed', width, rows };
  }
}

// Compare ink at the same vertical positions. A displaced line loses overlap
// even if the total amount of text on the screen stays constant.
export function measureStreamingFrames(frames: (Sample | undefined)[], times: number[]) {
  if (frames.length !== times.length || frames[0] || frames.at(-1)) {
    throw new Error('Include the start and end of the entire replay.');
  }
  if (times.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= times[i - 1]))) {
    throw new Error('Expected increasing video timestamps.');
  }
  const runs = [];
  for (let i = 0; i < frames.length;) {
    const sample = frames[i];
    if (!sample) {
      i++;
      continue;
    }
    const start = i;
    while (frames[i]?.kind === sample.kind) i++;
    const reference = frames[i - 1]!.rows;
    const total = reference.reduce((a, b) => a + b, 0);
    // The stripe grows from half width to 80% during appends and reaches
    // full width on completion. Require evidence of all three phases.
    const fullWidth = frames[i - 1]!.width;
    const durationMs = Math.round(times[i - 1] - times[start]);
    const flow = frames
      .slice(start, i)
      .filter((f): f is Sample => !!f && f.width > fullWidth * 0.55 && f.width < fullWidth * 0.85);
    if (
      fullWidth < 150 ||
      sample.width > fullWidth * 0.55 ||
      flow.length < 10 ||
      !flow.some((f) => f.width >= fullWidth * 0.75) ||
      total < 1000 ||
      total > 2000000 ||
      durationMs < 3000
    ) {
      runs.push({ kind: sample.kind, incomplete: true, durationMs, streamingFrames: flow.length });
      continue;
    }
    let firstMs: number | undefined;
    let lateContent = false;
    let blankFrames = 0;
    let unstableFrames = 0;
    for (let j = start; j < i; j++) {
      const rows = frames[j]!.rows;
      const overlap = rows.reduce((sum, ink, y) => sum + Math.min(ink, reference[y]), 0) / total;
      if (firstMs === undefined) {
        if (overlap >= 0.9) {
          firstMs = Math.round(times[j] - times[start]);
          lateContent = frames[j]!.width >= fullWidth * 0.85;
        }
      } else if (rows.reduce((a, b) => a + b, 0) < total * 0.1) blankFrames++;
      else if (overlap < 0.8) unstableFrames++;
    }
    runs.push({
      kind: sample.kind,
      frames: i - start,
      firstMs,
      lateContent,
      blankFrames,
      unstableFrames,
    });
  }
  if (runs.length !== 6 || runs.some((run, i) => run.kind !== (i % 2 ? 'mixed' : 'prose'))) {
    throw new Error('Expected three alternating prose and mixed pairs in light mode.');
  }
  return runs;
}

async function measure(file: string) {
  if (!file) throw new Error('Pass a complete light-mode Streaming replay recording.');
  const child = spawn(process.env.FFMPEG || 'ffmpeg', [
    '-nostdin',
    '-nostats',
    '-i',
    resolve(file),
    '-an',
    '-vf',
    `scale=${WIDTH}:${HEIGHT}:flags=area,showinfo`,
    '-fps_mode',
    'passthrough',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    '-',
  ]);
  const frames: (Sample | undefined)[] = [];
  let logs = '';
  let buffer = Buffer.alloc(0);
  child.stderr.on('data', (data) => {
    logs += data;
  });
  child.stdout.on('data', (data: Buffer) => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= FRAME_BYTES) {
      frames.push(sampleStreamingFrame(buffer.subarray(0, FRAME_BYTES)));
      buffer = buffer.subarray(FRAME_BYTES);
    }
  });
  const code = await new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', done);
  });
  if (code || buffer.length)
    throw new Error('Video decode failed. Check the recording and FFmpeg.');
  const times = Array.from(logs.matchAll(/pts_time:\s*(\S+)/g), (m) => Number(m[1]) * 1000);
  const results = measureStreamingFrames(frames, times);
  console.log(JSON.stringify(results, null, 2));
  if (results.some((r) => r.incomplete || r.lateContent || r.blankFrames || r.unstableFrames))
    process.exitCode = 1;
}

if (require.main === module) {
  measure(process.argv[2]).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
