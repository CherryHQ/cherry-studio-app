import {
  getDuplicateModelNames,
  getProviderModelIdDisplay,
  resolveDisplayedProviderModelId,
} from '../providerModelIdentifier';

describe('providerModelIdentifier', () => {
  describe('getDuplicateModelNames', () => {
    it('detects case-insensitive and trimmed duplicate names while ignoring blanks', () => {
      const duplicates = getDuplicateModelNames([
        { name: 'DeepSeek R1' },
        { name: ' deepseek r1 ' },
        { name: 'GPT-4o' },
        { name: '   ' },
        { name: '' },
      ]);

      expect(duplicates.has('deepseek r1')).toBe(true);
      expect(duplicates.has('gpt-4o')).toBe(false);
      expect(duplicates.size).toBe(1);
    });

    it('returns an empty set when all model names are unique', () => {
      const duplicates = getDuplicateModelNames([{ name: 'Claude' }, { name: 'Gemini' }]);
      expect(duplicates.size).toBe(0);
    });
  });

  describe('getProviderModelIdDisplay', () => {
    it('returns always for names in the duplicate set and distinct otherwise', () => {
      const duplicates = new Set(['gpt-4o']);
      expect(getProviderModelIdDisplay({ name: ' GPT-4o ' }, duplicates)).toBe('always');
      expect(getProviderModelIdDisplay({ name: 'Claude' }, duplicates)).toBe('distinct');
    });
  });

  describe('resolveDisplayedProviderModelId', () => {
    it('hides the model id in hidden mode', () => {
      expect(
        resolveDisplayedProviderModelId(
          { modelId: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1' },
          'hidden',
        ),
      ).toBeUndefined();
    });

    it('shows the trimmed model id only when distinct from the display name in distinct mode', () => {
      expect(
        resolveDisplayedProviderModelId(
          { modelId: ' deepseek/deepseek-r1:free ', name: 'DeepSeek R1' },
          'distinct',
        ),
      ).toBe('deepseek/deepseek-r1:free');

      expect(
        resolveDisplayedProviderModelId({ modelId: 'gpt-4o', name: ' GPT-4o ' }, 'distinct'),
      ).toBeUndefined();

      expect(
        resolveDisplayedProviderModelId({ modelId: '   ', name: 'Empty' }, 'distinct'),
      ).toBeUndefined();
    });

    it('always shows a non-empty trimmed model id in always mode even when matching name', () => {
      expect(
        resolveDisplayedProviderModelId({ modelId: ' gpt-4o ', name: 'gpt-4o' }, 'always'),
      ).toBe('gpt-4o');

      expect(
        resolveDisplayedProviderModelId({ modelId: '   ', name: 'Empty' }, 'always'),
      ).toBeUndefined();
    });
  });
});
