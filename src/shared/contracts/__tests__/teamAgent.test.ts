import { stripRestoredTeamDraft } from '../teamAgent';

describe('stripRestoredTeamDraft', () => {
  test.each([
    ['send', '  send  ', ''],
    ['next', '   ', 'next'],
    ['send again', 'send', 'send again'],
    ['draft\nsend', 'send', 'draft\nsend'],
    ['send\nsend', 'send', 'send'],
    ['  send  \n  next\n', 'send', '  next\n'],
    ['first\nsecond\nnext', ' first\nsecond ', 'next'],
    [' first\nsecond \nnext', ' first\nsecond ', 'next'],
  ])('restores %j after confirming %j', (current, accepted, remaining) => {
    expect(stripRestoredTeamDraft(current, accepted)).toBe(remaining);
  });
});
