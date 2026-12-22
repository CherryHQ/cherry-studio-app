import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { KeepAliveTabDeck } from '../keep-alive-tab-deck';

jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => '#ffffff',
}));

describe('KeepAliveTabDeck', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps visited tabs mounted with visibility and accessibility flags matching focus', () => {
    const routes = [{ key: 'chat' }, { key: 'agents' }];
    const renderChat = jest.fn(() => null);
    const renderAgents = jest.fn(() => null);
    const renderFor = (key: string) => (key === 'chat' ? renderChat : renderAgents);

    act(() => {
      renderer = create(
        <KeepAliveTabDeck focusedKey="chat" renderFor={renderFor} routes={routes} />,
      );
    });

    const [, chatScene, agentsScene] = renderer!.root.findAllByType(View);

    expect(chatScene.props.accessibilityElementsHidden).toBe(false);
    expect(chatScene.props.importantForAccessibility).toBe('auto');
    expect(chatScene.props.pointerEvents).toBe('auto');
    expect(StyleSheet.flatten(chatScene.props.style as never)).toMatchObject({
      opacity: 1,
      zIndex: 1,
    });

    expect(agentsScene.props.accessibilityElementsHidden).toBe(true);
    expect(agentsScene.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(agentsScene.props.pointerEvents).toBe('none');
    expect(StyleSheet.flatten(agentsScene.props.style as never)).toMatchObject({
      opacity: 0,
      zIndex: 0,
    });
  });

  it('skips re-rendering untouched inactive tabs when renderFor returns fresh closures', () => {
    const routes = [{ key: 'chat' }, { key: 'agents' }, { key: 'more' }];
    const renderCounts = { chat: 0, agents: 0, more: 0 };
    const makeRenderFor = () => (key: string) => () => {
      renderCounts[key as keyof typeof renderCounts] += 1;
      return null;
    };

    act(() => {
      renderer = create(
        <KeepAliveTabDeck focusedKey="chat" renderFor={makeRenderFor()} routes={routes} />,
      );
    });
    expect(renderCounts).toEqual({ chat: 1, agents: 1, more: 1 });

    act(() => {
      renderer!.update(
        <KeepAliveTabDeck focusedKey="agents" renderFor={makeRenderFor()} routes={routes} />,
      );
    });
    expect(renderCounts).toEqual({ chat: 2, agents: 2, more: 1 });

    act(() => {
      renderer!.update(
        <KeepAliveTabDeck focusedKey="chat" renderFor={makeRenderFor()} routes={routes} />,
      );
    });
    expect(renderCounts).toEqual({ chat: 3, agents: 3, more: 1 });
  });
});
