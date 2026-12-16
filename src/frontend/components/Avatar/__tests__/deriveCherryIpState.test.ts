import type { CherryMessagePart } from '@/shared/data/types/message';

import { deriveCherryIpStateFromMessage } from '../utils/deriveCherryIpState';

describe('deriveCherryIpStateFromMessage', () => {
  it('maps terminal statuses and justCompleted celebration state', () => {
    expect(deriveCherryIpStateFromMessage('success', [], false, false)).toBe('idle');
    expect(deriveCherryIpStateFromMessage('success', [], true, false)).toBe('success');
    expect(deriveCherryIpStateFromMessage('error', [], true, false)).toBe('error');
    expect(deriveCherryIpStateFromMessage('paused', [], false, false)).toBe('paused');
  });

  it('maps live streaming parts to thinking, searching, running, paused, and error', () => {
    expect(deriveCherryIpStateFromMessage('pending', [], false, true)).toBe('thinking');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'reasoning', text: 'hmm', state: 'streaming' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('thinking');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'reasoning', text: 'done', state: 'done' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-web_search', state: 'input-available' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('searching');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-bash', state: 'input-available' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'tool-bash', state: 'approval-requested' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('paused');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'text', text: 'hello' }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('running');

    expect(
      deriveCherryIpStateFromMessage(
        'pending',
        [{ type: 'data-error', data: { message: 'boom' } }] as unknown as CherryMessagePart[],
        false,
        true,
      ),
    ).toBe('error');
  });
});
