import type { RuntimeReasoning } from '@shared/data/types/model';

import { computeBudgetTokens, resolveBudgetTokens } from '../reasoning';

const reasoning = {
  selectableEfforts: ['low', 'high'],
  thinkingTokenLimits: { min: 1024, max: 64_000 },
} satisfies RuntimeReasoning;

describe('resolveBudgetTokens', () => {
  it('computes from descriptor-declared limits', () => {
    expect(resolveBudgetTokens('low', reasoning)).toBe(
      computeBudgetTokens(reasoning.thinkingTokenLimits, 0.05),
    );
    expect(resolveBudgetTokens('high', reasoning)).toBe(
      computeBudgetTokens(reasoning.thinkingTokenLimits, 0.8),
    );
  });

  it('does not infer limits when the descriptor omits them', () => {
    expect(resolveBudgetTokens('high', undefined)).toBeUndefined();
    expect(resolveBudgetTokens('high', { selectableEfforts: ['high'] })).toBeUndefined();
  });

  it('leaves the budget unset for none and default', () => {
    expect(resolveBudgetTokens('none', reasoning)).toBeUndefined();
    expect(resolveBudgetTokens('default', reasoning)).toBeUndefined();
  });

  it('caps the budget at maxTokens', () => {
    expect(resolveBudgetTokens('high', reasoning, 2048)).toBe(2048);
  });

  it('gives ultra the declared ceiling and still respects an output cap', () => {
    expect(resolveBudgetTokens('ultra', reasoning)).toBe(64_000);
    expect(resolveBudgetTokens('auto', { ...reasoning, defaultEffort: 'ultra' }, 8192)).toBe(8192);
  });
});
