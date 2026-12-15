import { isInlineStepperRange } from '../range';
describe('parameter control', () => {
  it('reserves an inline stepper for a short list of discrete values', () => {
    expect(isInlineStepperRange({ min: 1, max: 10 })).toBe(true);
    expect(isInlineStepperRange({ min: 1, max: 11 })).toBe(false);
    expect(isInlineStepperRange({ min: 0, max: 1, step: 0.1 })).toBe(false);
    expect(isInlineStepperRange({ min: 0.5, max: 2, step: 1 })).toBe(false);
    expect(isInlineStepperRange({ min: 1, max: 1 })).toBe(false);
  });
});
