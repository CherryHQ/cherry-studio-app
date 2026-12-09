import { BargeInArbiter } from '../index';

describe('BargeInArbiter', () => {
  it('ducks on speech start and resumes smoothly on backchannel words', () => {
    const arbiter = new BargeInArbiter({ duckGain: 0.15, confirmMs: 1200 });

    expect(arbiter.onSpeechStart(true, 1000)).toEqual({ action: 'duck', gain: 0.15 });
    expect(arbiter.getState()).toBe('ducking');

    expect(arbiter.onTranscriptUpdate('嗯', false, 1200)).toEqual({ action: 'none' });
    expect(arbiter.onTranscriptUpdate('好的', true, 1400)).toEqual({ action: 'resume', gain: 1 });
    expect(arbiter.getState()).toBe('idle');
  });

  it('confirms immediately on stop command', () => {
    const arbiter = new BargeInArbiter();
    expect(arbiter.onSpeechStart(true, 100)).toEqual({ action: 'duck', gain: 0.15 });
    expect(arbiter.onTranscriptUpdate('等一下', false, 250)).toEqual({ action: 'confirm' });
    expect(arbiter.getState()).toBe('confirmed');
  });

  it('confirms on sustained speech timeout or substantive non-backchannel text', () => {
    const arbiter = new BargeInArbiter({ confirmMs: 1000 });
    arbiter.onSpeechStart(true, 100);
    expect(arbiter.tick(900)).toEqual({ action: 'none' });
    expect(arbiter.tick(1150)).toEqual({ action: 'confirm' });

    arbiter.reset();
    arbiter.onSpeechStart(true, 2000);
    expect(arbiter.onTranscriptUpdate('请帮我改成明天下午', false, 2200)).toEqual({
      action: 'confirm',
    });
  });
});
