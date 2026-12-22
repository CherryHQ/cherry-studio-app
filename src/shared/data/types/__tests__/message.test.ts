import { MessageStatusSchema } from '../message';

describe('message presentation contracts', () => {
  test('accepts statuses projected by the shared message renderer', () => {
    expect(MessageStatusSchema.safeParse('success').success).toBe(true);
    expect(MessageStatusSchema.safeParse('cancelled').success).toBe(false);
  });
});
