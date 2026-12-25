import { describe, expect, it, vi } from 'vitest';

import { BedrockExtension, extensions } from '../registry/definitions';

const importBedrock = vi.hoisted(() => vi.fn());
vi.mock('@ai-sdk/amazon-bedrock', () => {
  importBedrock();
  return { createAmazonBedrock: vi.fn() };
});

describe('BedrockExtension', () => {
  it('is included in the portable extension set', () => {
    expect(extensions).toContain(BedrockExtension);
    expect(importBedrock).not.toHaveBeenCalled();
  });

  it('creates a Bedrock provider when its factory is called', () => {
    const provider = BedrockExtension.config.create({ region: 'us-east-1' });
    expect(provider.languageModel('anthropic.claude-sonnet-4-20250514-v1:0').provider).toBe(
      'amazon-bedrock',
    );
  });
});
