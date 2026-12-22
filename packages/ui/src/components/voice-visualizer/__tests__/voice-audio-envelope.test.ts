import {
  advanceVoiceEnvelope,
  computeMonochromeBarScale,
  VOICE_CLOCK_WRAP_SECONDS,
  VOICE_LISTENING_IDLE_FLOOR,
  voicePhaseToCode,
} from '../voice-audio-envelope';

test('maps voice phases to deterministic GPU phase codes', () => {
  expect(voicePhaseToCode('idle')).toBe(0);
  expect(voicePhaseToCode('starting')).toBe(1);
  expect(voicePhaseToCode('listening')).toBe(2);
  expect(voicePhaseToCode('finishing')).toBe(3);
});

describe('advanceVoiceEnvelope', () => {
  test('smooths 10Hz raw levels with faster attack than release and slow peak decay', () => {
    const idleState = { level: 0, peak: 0, presence: 0, time: 0 };
    const attack = advanceVoiceEnvelope(idleState, {
      dtSeconds: 0.016,
      phaseCode: 2,
      rawLevel: 0.9,
      reducedMotion: false,
    });
    expect(attack.level).toBeGreaterThan(0.2);
    expect(attack.peak).toBe(attack.level);
    expect(attack.presence).toBeGreaterThan(0);

    const release = advanceVoiceEnvelope(
      { level: 0.8, peak: 0.9, presence: 1, time: 1 },
      {
        dtSeconds: 0.016,
        phaseCode: 2,
        rawLevel: 0,
        reducedMotion: false,
      },
    );
    // Attack delta on 16ms toward 0.9 (~0.24) is notably larger than release delta from 0.8 toward 0.06 (~0.06).
    expect(0.8 - release.level).toBeLessThan(attack.level);
    expect(release.peak).toBeGreaterThan(release.level);
    expect(release.peak).toBeLessThan(0.9);
  });

  test('applies subtle listening idle floor and wraps clock at 1200s', () => {
    let state = { level: 0, peak: 0, presence: 1, time: VOICE_CLOCK_WRAP_SECONDS - 0.01 };
    for (let i = 0; i < 30; i += 1) {
      state = advanceVoiceEnvelope(state, {
        dtSeconds: 0.016,
        phaseCode: 2,
        rawLevel: 0,
        reducedMotion: false,
      });
    }
    expect(state.level).toBeCloseTo(VOICE_LISTENING_IDLE_FLOOR, 2);
    expect(state.time).toBeLessThan(VOICE_CLOCK_WRAP_SECONDS);
    expect(state.time).toBeGreaterThanOrEqual(0);
  });

  test('freezes clock and snaps to settled silhouette when reducedMotion is enabled', () => {
    const settled = advanceVoiceEnvelope(
      { level: 0.1, peak: 0.2, presence: 0.4, time: 42 },
      {
        dtSeconds: 0.016,
        phaseCode: 2,
        rawLevel: 0.95,
        reducedMotion: true,
      },
    );
    expect(settled).toEqual({
      level: 0.45,
      peak: 0.45,
      presence: 1,
      time: 0,
    });
  });
});

describe('computeMonochromeBarScale', () => {
  test('stays within [0.12, 1] across all phases and stays deterministic under reducedMotion', () => {
    for (const phaseCode of [0, 1, 2, 3]) {
      for (let index = 0; index < 24; index += 1) {
        const scale = computeMonochromeBarScale({
          audioLevel: 0.75,
          audioPeak: 0.85,
          count: 24,
          index,
          phaseCode,
          reducedMotion: false,
          time: 1.5,
        });
        expect(scale).toBeGreaterThanOrEqual(0.12);
        expect(scale).toBeLessThanOrEqual(1);
      }
    }

    const staticA = computeMonochromeBarScale({
      audioLevel: 0.9,
      audioPeak: 1,
      count: 24,
      index: 12,
      phaseCode: 2,
      reducedMotion: true,
      time: 0,
    });
    const staticB = computeMonochromeBarScale({
      audioLevel: 0.1,
      audioPeak: 0.1,
      count: 24,
      index: 12,
      phaseCode: 2,
      reducedMotion: true,
      time: 99,
    });
    expect(staticA).toBe(staticB);
    expect(staticA).toBeGreaterThan(0.6);
  });
});
