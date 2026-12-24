import { MessageListLiveTailProvider } from '@cherrystudio/ui/layout';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageSelectionActionProvider } from '../MessageSelectionActionContext';
import { PartMarkdown } from '../PartMarkdown';

const mockMarkdownRenders: string[] = [];
jest.mock('@/frontend/components/MarkdownText', () => ({
  MarkdownText: (props: { markdown: string }) => {
    mockMarkdownRenders.push(props.markdown);
    return jest.requireActual('react').createElement('MarkdownText', props);
  },
}));

describe('PartMarkdown', () => {
  let renderer: ReactTestRenderer | undefined;
  const render = (
    markdown: string,
    isStreaming: boolean,
    isVisible: boolean,
    selectable?: boolean,
    selecting?: boolean,
  ) => {
    const element = (
      <MessageListLiveTailProvider isVisible={isVisible}>
        <PartMarkdown
          isStreaming={isStreaming}
          markdown={markdown}
          selectable={selectable}
          selecting={selecting}
        />
      </MessageListLiveTailProvider>
    );
    act(() => {
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
  };
  const shown = () => renderer!.root.findByType('MarkdownText' as never).props.markdown;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  // Re-rendering a long streaming part re-lays out all of it natively, so text
  // growing below the viewport must not reach the renderer until it is seen.
  test('holds streaming text while the list end is off screen and catches up on return', () => {
    render('a', true, true);
    render('ab', true, true);
    expect(shown()).toBe('ab');

    render('abc', true, false);
    render('abcd', true, false);
    expect(shown()).toBe('ab');

    render('abcde', true, true);
    expect(shown()).toBe('abcde');
  });

  test('keeps a selected passage stable through settlement and catches up on dismissal', () => {
    render('First paragraph', true, true, false);
    render('First paragraph and more', true, true, true, true);
    expect(shown()).toBe('First paragraph');
    render('First paragraph and more.', false, true, true, true);
    expect(shown()).toBe('First paragraph');
    render('First paragraph and more.', false, true, false, false);
    expect(shown()).toBe('First paragraph and more.');
  });

  test('commits each visible chunk and resume exactly once', () => {
    render('a', true, true);
    mockMarkdownRenders.length = 0;
    render('ab', true, true);
    render('abc', true, true);
    expect(mockMarkdownRenders).toEqual(['ab', 'abc']);

    render('abcd', true, false);
    expect(shown()).toBe('abc');
    mockMarkdownRenders.length = 0;
    render('abcde', true, true);
    expect(mockMarkdownRenders).toEqual(['abcde']);
    render('abcdef', true, false);
    expect(shown()).toBe('abcde');
  });

  test('shows the full text once the part finishes, even off screen', () => {
    render('a', true, false);
    render('ab', true, false);
    expect(shown()).toBe('a');

    render('abc', false, false);
    expect(shown()).toBe('abc');
  });

  test('reaches only streaming parts when the list end scrolls in or out of view', () => {
    // One children element across updates, as mounted list rows keep theirs.
    const parts = (
      <>
        <PartMarkdown isStreaming={false} markdown="settled" />
        <PartMarkdown isStreaming markdown="streaming" />
      </>
    );
    const setVisible = (isVisible: boolean) => {
      const element = (
        <MessageListLiveTailProvider isVisible={isVisible}>{parts}</MessageListLiveTailProvider>
      );
      act(() => {
        if (renderer) renderer.update(element);
        else renderer = create(element);
      });
    };

    setVisible(true);
    mockMarkdownRenders.length = 0;
    setVisible(false);
    setVisible(true);

    expect(mockMarkdownRenders).toEqual(['streaming', 'streaming']);
  });

  test('always shows current text outside a message list', () => {
    act(() => {
      renderer = create(<PartMarkdown isStreaming markdown="a" />);
    });
    act(() => renderer!.update(<PartMarkdown isStreaming markdown="ab" />));
    expect(shown()).toBe('ab');
  });

  test('commits visible updates without render-phase state warnings and honors explicit selection', () => {
    render('a', true, true);
    const consoleError = jest.spyOn(console, 'error');
    try {
      render('ab', true, true);
      render('abc', true, false);
      expect(shown()).toBe('ab');

      render('abc', false, false, false);
      expect(renderer!.root.findByType('MarkdownText' as never).props).toMatchObject({
        markdown: 'abc',
        selectable: false,
      });
      expect(
        consoleError.mock.calls.filter(([message]) =>
          /while rendering|during render|too many re-renders/i.test(String(message)),
        ),
      ).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test('offers the host selection action for its message only', () => {
    const onPress = jest.fn();
    const element = (messageId?: string) => (
      <MessageSelectionActionProvider action={{ label: 'Quote', onPress }}>
        <PartMarkdown isStreaming={false} markdown="Answer" messageId={messageId} />
      </MessageSelectionActionProvider>
    );
    act(() => {
      renderer = create(element('answer-1'));
    });
    const action = renderer!.root.findByType('MarkdownText' as never).props.selectionAction;
    expect(action.label).toBe('Quote');
    action.onPress('Selected words');
    expect(onPress).toHaveBeenCalledWith({ messageId: 'answer-1', text: 'Selected words' });
    act(() => renderer!.update(element(undefined)));
    expect(
      renderer!.root.findByType('MarkdownText' as never).props.selectionAction,
    ).toBeUndefined();
  });
});
