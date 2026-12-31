import * as z from 'zod';

import { safeParseJson } from '@/shared/utils/safeParseJson';

import { type Protocol, publicResult, running, taskId } from './protocol';

const flatTask = z.object({ task_id: z.string() });
const progress = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .transform(Number),
  ])
  .optional();
const ppioResult = z.object({
  task: z.object({ status: z.string(), progress_percent: progress }),
  videos: z.array(z.object({ video_url: z.string() })).nullish(),
});

export const ppio: Protocol = {
  async submit(api, { model, prompt, firstFrame, lastFrame }) {
    return flatTask.parse(
      await api.post('/v3/video/create', {
        model,
        prompt,
        image: firstFrame,
        end_image: lastFrame,
      }),
    ).task_id;
  },
  async poll(api, id) {
    const result = ppioResult.parse(await api.get('/v3/async/task-result', { task_id: id }));
    switch (result.task.status) {
      case 'TASK_STATUS_SUCCEED':
        return publicResult(result.videos?.map((video) => video.video_url) ?? []);
      case 'TASK_STATUS_FAILED':
      case 'TASK_STATUS_CANCELED':
        return { state: 'failed' };
      default:
        return running(result.task.progress_percent);
    }
  },
};

const hubResult = z.object({ status: z.string(), progress });
export const aihubmix: Protocol = {
  async submit(api, { model, prompt, firstFrame }) {
    return z
      .object({ id: z.string() })
      .parse(await api.post('/videos', { model, prompt, input_reference: firstFrame })).id;
  },
  async poll(api, id) {
    const result = hubResult.parse(await api.get(`/videos/${encodeURIComponent(id)}`));
    switch (result.status) {
      case 'completed':
        return {
          state: 'ready',
          artifacts: [api.content(`/videos/${encodeURIComponent(id)}/content`)],
        };
      case 'failed':
      case 'cancelled':
      case 'canceled':
        return { state: 'failed' };
      default:
        return running(result.progress);
    }
  },
};

const hailuoResponse = z.object({
  base_resp: z.object({ status_code: z.number() }).optional(),
  task_id: z.string().optional(),
  status: z.string().optional(),
  file_id: z.string().optional(),
  file: z.object({ download_url: z.string() }).optional(),
});

function readHailuo(data: unknown) {
  const result = hailuoResponse.parse(data);
  if (result.base_resp && result.base_resp.status_code !== 0)
    throw new Error('Video service rejected the request');
  return result;
}

export const hailuo: Protocol = {
  async submit(api, { model, prompt, firstFrame, lastFrame }) {
    return taskId(
      readHailuo(
        await api.post('/video_generation', {
          model,
          prompt,
          first_frame_image: firstFrame,
          last_frame_image: lastFrame,
        }),
      ).task_id,
    );
  },
  async poll(api, id) {
    const query = readHailuo(await api.get('/query/video_generation', { task_id: id }));
    if (query.status === 'Failed') return { state: 'failed' };
    if (query.status !== 'Success') return running();
    const result = readHailuo(
      await api.get('/files/retrieve', { task_id: id, file_id: taskId(query.file_id) }),
    );
    return publicResult([result.file?.download_url]);
  },
};

const envelope = z.object({
  output: z.array(z.object({ content: z.array(z.object({ text: z.string() })) })),
});
function responseText(data: unknown) {
  const text = envelope.parse(data).output[0]?.content[0]?.text;
  if (!text) throw new Error('Video response missing');
  return text;
}

const horseTask = z.object({
  task_id: z.string().optional(),
  task_status: z.string().optional(),
  video_url: z.string().nullish(),
});
function readHorse(data: unknown) {
  const result = safeParseJson(responseText(data));
  if (!result.ok) throw new Error('Invalid video response');
  return horseTask.parse(result.value);
}

export const happyhorse: Protocol = {
  async submit(api, { model, prompt, firstFrame }) {
    const media = firstFrame ? [{ type: 'first_frame', url: firstFrame }] : undefined;
    const result = await api.post('/responses', {
      model,
      input: [{ prompt, media }],
      parameters: {},
    });
    return taskId(readHorse(result).task_id);
  },
  async poll(api, id) {
    const task = readHorse(await api.post('/responses', { model: 'happyhorse-get', input: id }));
    switch (task.task_status?.toUpperCase()) {
      case 'SUCCEEDED':
        return publicResult([task.video_url]);
      case 'CANCELED':
      case 'CANCELLED':
      case 'EXPIRED':
      case 'FAILED':
        return { state: 'failed' };
      default:
        return running();
    }
  },
};

export const vidu: Protocol = {
  async submit(api, { model, prompt, firstFrame, lastFrame }) {
    const body = lastFrame
      ? { model, input: [firstFrame, lastFrame], prompt }
      : { model, input: prompt, images: firstFrame ? [firstFrame] : undefined };
    return flatTask.parse(await api.post('/responses', body)).task_id;
  },
  async poll(api, id) {
    const text = responseText(
      await api.post('/responses', { model: 'vidu-get', input: id, stream: false }),
    );
    const url =
      /视频URL[:：]\s*(https:\/\/\S+)/i.exec(text)?.[1] ??
      /https:\/\/[^\s]+\.mp4(?:\?[^\s]*)?/i.exec(text)?.[0];
    if (url) return publicResult([url]);
    return /失败|error|failed/i.test(text) ? { state: 'failed' } : running();
  },
};
