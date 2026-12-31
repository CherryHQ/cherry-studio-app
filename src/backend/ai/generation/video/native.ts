import * as z from 'zod';

import { type Protocol, publicResult, running } from './protocol';

const arkPath = '/contents/generations/tasks';
const arkResult = z.object({
  status: z.string(),
  content: z.object({ video_url: z.string().optional() }).nullish(),
});

function arkImage(url: string, role: 'first_frame' | 'last_frame' | 'reference_image') {
  return { type: 'image_url', image_url: { url }, role };
}

export const ark: Protocol = {
  async submit(api, { model, prompt, firstFrame, lastFrame, images, audio, request }) {
    const content = [
      { type: 'text', text: prompt },
      ...(firstFrame ? [arkImage(firstFrame, 'first_frame')] : []),
      ...(lastFrame ? [arkImage(lastFrame, 'last_frame')] : []),
      ...images.map((url) => arkImage(url, 'reference_image')),
      ...(audio ? [{ type: 'audio_url', audio_url: { url: audio }, role: 'reference_audio' }] : []),
    ];
    const result = await api.post(arkPath, {
      model,
      content,
      duration: request.duration,
      ratio: request.ratio,
      resolution: request.resolution,
      generate_audio: request.generateAudio,
    });
    return z.object({ id: z.string() }).parse(result).id;
  },
  async poll(api, id) {
    const result = arkResult.parse(await api.get(`${arkPath}/${encodeURIComponent(id)}`));
    switch (result.status) {
      case 'succeeded':
        return publicResult([result.content?.video_url]);
      case 'failed':
      case 'expired':
      case 'cancelled':
      case 'canceled':
        return { state: 'failed' };
      default:
        return running();
    }
  },
};

const grokResult = z.object({
  status: z.string().optional(),
  video: z
    .object({ url: z.string().optional(), respect_moderation: z.boolean().optional() })
    .nullish(),
});

export const xai: Protocol = {
  async submit(api, { model, prompt, firstFrame, images, video, request }) {
    const route =
      request.mode === 'edit' ? 'edits' : request.mode === 'extend' ? 'extensions' : 'generations';
    const result = await api.post(`/videos/${route}`, {
      model,
      prompt,
      duration: request.duration,
      aspect_ratio: request.ratio,
      resolution: request.resolution,
      image: firstFrame ? { url: firstFrame } : undefined,
      video: video ? { url: video } : undefined,
      reference_images: images.length ? images.map((url) => ({ url })) : undefined,
    });
    return z.object({ request_id: z.string() }).parse(result).request_id;
  },
  async poll(api, id) {
    const { status, video } = grokResult.parse(await api.get(`/videos/${encodeURIComponent(id)}`));
    if (video?.respect_moderation === false || status === 'expired' || status === 'failed')
      return { state: 'failed' };
    if (status === 'done' || (!status && video?.url)) return publicResult([video?.url]);
    return running();
  },
};
