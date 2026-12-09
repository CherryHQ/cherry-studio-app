import type { AudioChunk } from '../contracts/audio';

interface SpokenSentenceEntry {
  readonly text: string;
  durationMs: number;
}

export function estimateAudioChunkDurationMs(chunk: AudioChunk): number {
  if (chunk.encoding === 'pcm16') {
    const sampleRate = chunk.pcmFormat?.sampleRate ?? chunk.sampleRate ?? 24000;
    const channels = chunk.pcmFormat?.channels ?? 1;
    const bytesPerSecond = sampleRate * channels * 2;
    if (bytesPerSecond <= 0) return 0;
    return (chunk.data.byteLength / bytesPerSecond) * 1000;
  }
  return 0;
}

/**
 * Tracks spoken sentences and their synthesized audio durations so that an interruption
 * can accurately report what portion of the assistant reply the user actually heard.
 */
export class HeardTextTracker {
  private readonly entries: SpokenSentenceEntry[] = [];

  reset(): void {
    this.entries.length = 0;
  }

  addSentence(text: string): number {
    this.entries.push({ text, durationMs: 0 });
    return this.entries.length - 1;
  }

  recordAudio(sentenceIndex: number, chunk: AudioChunk): void {
    const entry = this.entries[sentenceIndex];
    if (!entry) return;
    entry.durationMs += estimateAudioChunkDurationMs(chunk);
  }

  getHeardText(playedDurationMs?: number): string {
    if (this.entries.length === 0) return '';
    if (playedDurationMs === undefined || !Number.isFinite(playedDurationMs)) {
      return this.entries.map((entry) => entry.text).join(' ');
    }
    if (playedDurationMs <= 0) return '';

    let remainingMs = playedDurationMs;
    const heardParts: string[] = [];
    for (const entry of this.entries) {
      if (remainingMs <= 0) break;
      if (entry.durationMs <= 0 || remainingMs >= entry.durationMs) {
        heardParts.push(entry.text);
        remainingMs -= entry.durationMs;
      } else {
        const ratio = Math.max(0.1, Math.min(1, remainingMs / entry.durationMs));
        const charCount = Math.max(1, Math.round(entry.text.length * ratio));
        heardParts.push(entry.text.slice(0, charCount));
        remainingMs = 0;
      }
    }
    return heardParts.join(' ').trim();
  }

  formatCutNote(playedDurationMs?: number): string | undefined {
    const heard = this.getHeardText(playedDurationMs);
    if (!heard) return undefined;
    const tail = heard.length > 120 ? `…${heard.slice(-120)}` : heard;
    return `[User interrupted after hearing: "${tail}"]`;
  }
}
