import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceProvider } from '@/frontend/data/PreferenceProvider';
import type { PreferenceClient } from '@/shared/data/preference';

import { AppearancePreferenceObserver } from '../index';

const mockApplyTheme = jest.fn();
jest.mock('@cherrystudio/ui/utils', () => ({
  applyTheme: (...args: unknown[]) => mockApplyTheme(...args),
}));
jest.mock('@/frontend/data/hooks', () => jest.requireActual('@/frontend/data/hooks/usePreference'));

test('applies a committed preference batch once outside settings without writing it back', () => {
  let snapshot = { themeMode: 'light', fontSizeStep: 0 };
  const listeners = new Map<string, () => void>();
  const client: PreferenceClient = {
    getCachedValue: jest.fn(),
    getMultipleCached: jest.fn(() => snapshot) as PreferenceClient['getMultipleCached'],
    set: jest.fn(),
    setMultiple: jest.fn(),
    subscribeChange: (key) => (listener) => {
      listeners.set(key, listener);
      return () => listeners.delete(key);
    },
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <PreferenceProvider preference={client}>
        <AppearancePreferenceObserver />
      </PreferenceProvider>,
    );
  });
  expect(mockApplyTheme).toHaveBeenLastCalledWith('light', 0);
  expect([...listeners.keys()].sort()).toEqual(['ui.font_size_step', 'ui.theme_mode']);
  mockApplyTheme.mockClear();
  act(() => {
    snapshot = { themeMode: 'system', fontSizeStep: 1 };
    for (const notify of listeners.values()) notify();
  });
  expect(mockApplyTheme.mock.calls).toEqual([['system', 1]]);
  expect(client.set).not.toHaveBeenCalled();
  expect(client.setMultiple).not.toHaveBeenCalled();
  act(() => renderer.unmount());
  expect(listeners.size).toBe(0);
});
