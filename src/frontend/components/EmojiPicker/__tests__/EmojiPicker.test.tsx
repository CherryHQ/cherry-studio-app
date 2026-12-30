import { EmojiGrid, type EmojiGridProps } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';

import { EmojiPicker } from '..';

jest.mock('@cherrystudio/ui/components', () => ({ EmojiGrid: () => null }));
jest.mock('@/frontend/data/hooks', () => ({
  usePersistCache: jest.requireActual('@/frontend/data/hooks/useCache').usePersistCache,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'zh-CN' }, t: (key: string) => key }),
}));

const key = 'ui.emoji.recently_used';
let tree: ReactTestRenderer;
const grid = () => tree.root.findByType(EmojiGrid).props as EmojiGridProps;

afterEach(() => {
  act(() => tree.unmount());
  cacheService.cleanup();
});

it('treats search as a preview and only records a confirmed pick', () => {
  const onSelect = jest.fn();
  act(() => {
    tree = create(<EmojiPicker value="❤" onSelect={onSelect} />);
  });
  expect(grid().selectedValue).toBe('❤️');
  act(() => grid().onChangeQuery('👩🏽‍💻'));
  expect(grid().sections[0].items[0].value).toBe('👩🏽‍💻');
  expect(onSelect).not.toHaveBeenCalled();
  expect(cacheService.getPersist(key)).toEqual([]);

  act(() => grid().onSelect(grid().sections[0].items[0].value));
  expect(onSelect.mock.calls).toEqual([['👩🏽‍💻']]);
  expect(cacheService.getPersist(key)).toEqual(['👩🏽‍💻']);
  expect(grid().selectedValue).toBe('❤️');
});

it('only sends a complete catalog entry to the host and recent history', () => {
  const onSelect = jest.fn();
  act(() => {
    tree = create(<EmojiPicker onSelect={onSelect} />);
  });
  act(() => {
    for (const input of [
      'hello',
      '你好',
      '(♥_♥)',
      '✨(≧▽≦)✨',
      '🦊 ',
      '🦊abc',
      '🦊🚀',
      '🦊🦊',
      '🇨',
      '🧑‍',
      '1\ufe0f',
    ]) {
      grid().onSelect(input);
    }
  });
  expect(onSelect).not.toHaveBeenCalled();
  expect(cacheService.getPersist(key)).toEqual([]);

  act(() => grid().onSelect('❤'));
  expect(onSelect.mock.calls).toEqual([['❤️']]);
  expect(cacheService.getPersist(key)).toEqual(['❤️']);
});

it('keeps rows still through dismissal and merges with other picks before reopening', () => {
  cacheService.setPersist(key, ['🦊']);
  const onSelect = jest.fn();
  act(() => {
    tree = create(<EmojiPicker onSelect={onSelect} />);
  });
  const recentValues = () => grid().sections[0].items.map((item) => item.value);
  act(() => cacheService.setPersist(key, ['🍒', '🦊']));
  act(() => grid().onSelect('🚀'));
  expect(recentValues()).toEqual(['🦊']);
  expect(cacheService.getPersist(key)).toEqual(['🚀', '🍒', '🦊']);

  act(() => grid().onChangeQuery('火箭'));
  act(() => tree.update(<EmojiPicker key="reopened" onSelect={onSelect} />));
  expect(grid().query).toBe('');
  expect(recentValues()).toEqual(['🚀', '🍒', '🦊']);
});
