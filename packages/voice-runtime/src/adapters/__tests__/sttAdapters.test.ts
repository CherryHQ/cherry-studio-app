import type { SttTranscriptEvent } from '../../contracts/sessions';
import {
  createDashScopeSttStreamSession,
  createOpenAiRealtimeSttSession,
  createOpenAiSttBatchAdapter,
  createVolcengineSttStreamSession,
} from '../index';
import {
  decodeVolcFrame,
  encodeVolcJsonFrame,
  VolcMessageFlags,
  VolcMessageType,
} from '../internal/volcengineProtocol';
import { createMockWsFactory } from './mockWebSocket';

describe('STT adapters', () => {
  it('supports OpenAI batch multipart JSON and text/plain fallback', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ text: '  hello world  ', language: 'en', duration: 1.5 }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response('plain text fallback\n', { status: 200 }));

    const adapter = createOpenAiSttBatchAdapter({ apiKey: 'sk-test' }, { fetch: fetchMock });
    const jsonResult = await adapter.transcribe({
      audio: new Uint8Array([1, 2, 3]),
      mimeType: 'audio/wav',
    });
    expect(jsonResult).toEqual({ text: 'hello world', language: 'en', durationSeconds: 1.5 });

    const plainResult = await adapter.transcribe({
      audio: new Uint8Array([4, 5, 6]),
      mimeType: 'audio/wav',
    });
    expect(plainResult).toEqual({ text: 'plain text fallback' });
  });

  it('streams OpenAI Realtime transcription events', async () => {
    const { sockets, createWebSocket } = createMockWsFactory();
    const session = createOpenAiRealtimeSttSession(
      { credential: { apiKey: 'sk-test' }, language: 'zh' },
      { createWebSocket },
    );
    const events: SttTranscriptEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.connect();
    const ws = sockets[0]!;
    expect(ws.options?.headers?.['OpenAI-Beta']).toBeUndefined();
    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(ws.sent[0] as string)).toMatchObject({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            transcription: { model: 'gpt-4o-mini-transcribe', language: 'zh' },
          },
        },
      },
    });

    session.sendPcm(new Uint8Array([1, 2, 3, 4]));
    session.commit();
    expect(JSON.parse(ws.sent[1] as string)).toMatchObject({ type: 'input_audio_buffer.append' });
    expect(JSON.parse(ws.sent[2] as string)).toMatchObject({ type: 'input_audio_buffer.commit' });

    ws.emitMessage(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.delta',
        delta: '你好',
      }),
    );
    ws.emitMessage(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.completed',
        transcript: '你好世界',
      }),
    );

    expect(events).toEqual([
      { type: 'partial', text: '你好' },
      { type: 'final', text: '你好世界', isEndpoint: true },
    ]);
    await session.close();
  });

  it('encodes and decodes Volcengine binary ASR frames', async () => {
    const { sockets, createWebSocket } = createMockWsFactory();
    const session = createVolcengineSttStreamSession(
      { credential: { appId: 'app-1', accessToken: 'tok-1' }, language: 'zh-CN' },
      { createWebSocket },
    );
    const events: SttTranscriptEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.connect();
    const ws = sockets[0]!;
    const initFrame = decodeVolcFrame(ws.sent[0] as Uint8Array);
    expect(initFrame.messageType).toBe(VolcMessageType.FULL_CLIENT_REQUEST);

    session.sendPcm(new Uint8Array([10, 20]));
    session.commit();
    const audioFrame = decodeVolcFrame(ws.sent[1] as Uint8Array);
    const commitFrame = decodeVolcFrame(ws.sent[2] as Uint8Array);
    expect(audioFrame.messageType).toBe(VolcMessageType.AUDIO_ONLY_REQUEST);
    expect(commitFrame.flags).toBe(VolcMessageFlags.LAST_NEG_SEQUENCE);

    ws.emitMessage(
      encodeVolcJsonFrame({
        messageType: VolcMessageType.FULL_SERVER_RESPONSE,
        flags: VolcMessageFlags.POS_SEQUENCE,
        sequence: 1,
        json: { result: { text: '正在说话', utterances: [{ text: '正在说话', definite: false }] } },
      }),
    );
    ws.emitMessage(
      encodeVolcJsonFrame({
        messageType: VolcMessageType.FULL_SERVER_RESPONSE,
        flags: VolcMessageFlags.LAST_NEG_SEQUENCE,
        sequence: -2,
        json: { result: { text: '已经说完', utterances: [{ text: '已经说完', definite: true }] } },
      }),
    );
    ws.emitMessage(
      encodeVolcJsonFrame({
        messageType: VolcMessageType.FULL_SERVER_RESPONSE,
        flags: VolcMessageFlags.LAST_NEG_SEQUENCE,
        sequence: -3,
        json: {
          result: {
            text: '已经说完 下一句',
            utterances: [{ text: '下一句', definite: true }],
          },
        },
      }),
    );

    expect(events).toEqual([
      { type: 'partial', text: '正在说话', isEndpoint: false },
      { type: 'final', text: '已经说完', isEndpoint: true },
      { type: 'final', text: '下一句', isEndpoint: true },
    ]);
    await session.close();
  });

  it('streams DashScope Fun-ASR WebSocket events', async () => {
    const { sockets, createWebSocket } = createMockWsFactory();
    const session = createDashScopeSttStreamSession(
      { credential: { apiKey: 'ds-key', region: 'cn' } },
      { createWebSocket },
    );
    const events: SttTranscriptEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.connect();
    const ws = sockets[0]!;
    expect(JSON.parse(ws.sent[0] as string)).toMatchObject({
      header: { action: 'run-task' },
      payload: { model: 'fun-asr-realtime' },
    });

    session.sendPcm(new Uint8Array([1, 2]));
    session.commit();
    expect(ws.sent[1]).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(ws.sent[2] as string)).toMatchObject({
      header: { action: 'finish-task' },
    });

    ws.emitMessage(
      JSON.stringify({
        header: { event: 'result-generated' },
        payload: { output: { sentence: { text: '阿里云语音', sentence_end: true } } },
      }),
    );
    expect(events).toEqual([{ type: 'final', text: '阿里云语音', isEndpoint: true }]);
    await session.close();
  });
});
