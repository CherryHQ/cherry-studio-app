import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { SessionSearchResult } from '../sessionSearch';
import { useSessionSearchRequest } from '../useSessionSearch';

jest.mock('@/frontend/appShell/navigation/chat', () => ({ chatHref: jest.fn() }));
jest.mock('@/frontend/appShell/search', () => ({ useAppSearch: jest.fn() }));

jest.mock('@/frontend/data', () => ({ useApiClient: () => ({}) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

function Row({ query, result }: { query?: string; result: SessionSearchResult }) {
  const request = useSessionSearchRequest();
  return request.renderItem(result, query === undefined ? undefined : { query });
}

const createdAt = '2026-12-07T12:00:00.000Z';
const session: SessionSearchResult = {
  kind: 'session',
  item: {
    agentId: 'agent-1',
    createdAt,
    forkBoundaryMessageId: null,
    forkedFromSessionId: null,
    id: 'session-1',
    isNameManuallyEdited: true,
    lastActivityAt: createdAt,
    name: 'Plan for 2026',
    updatedAt: createdAt,
  },
};
const message: SessionSearchResult = {
  kind: 'message',
  query: 'plan',
  item: {
    agentId: 'agent-1',
    createdAt,
    messageId: 'message-1',
    sessionId: 'session-1',
    sessionTitle: 'Search Plans',
    snippet: 'A PLAN for the meeting.',
  },
};

describe('conversation search result highlighting', () => {
  let renderer: ReactTestRenderer;

  function render(result: SessionSearchResult, query?: string) {
    act(() => {
      renderer = create(<Row query={query} result={result} />);
    });
    const texts = renderer.root.findAllByType(Text);
    return {
      title: texts.find((node) => node.props.numberOfLines === 1)!,
      subtitle: texts.find((node) => node.props.numberOfLines === 2)!,
    };
  }

  afterEach(() => act(() => renderer.unmount()));

  test('emphasizes the title and snippet within each line-limited text element', () => {
    const { title, subtitle } = render(message, 'plan');

    const [, titleMatch] = title.findAllByType(Text);
    const [, snippetMatch] = subtitle.findAllByType(Text);
    expect(titleMatch.props.children).toBe('Plan');
    expect(titleMatch.props.className).toBe('font-semibold text-primary');
    expect(snippetMatch.props.children).toBe('PLAN');
    expect(snippetMatch.props.className).toBe('font-semibold text-primary');
    expect(title.props.children).toEqual(['Search ', expect.anything(), 's']);
    expect(subtitle.props.children).toEqual(['A ', expect.anything(), ' for the meeting.']);
  });

  test('emphasizes the conversation title and leaves its timestamp plain', () => {
    const { title, subtitle } = render(session, '2026');

    expect(
      title
        .findAllByType(Text)
        .slice(1)
        .map((node) => node.props.children),
    ).toEqual(['2026']);
    expect(subtitle.findAllByType(Text)).toHaveLength(1);
    expect(subtitle.props.children).toBe(new Date(createdAt).toLocaleString('en-US'));
  });

  test('includes the quotes when highlighting a literal conversation title match', () => {
    const { title } = render(
      { ...session, item: { ...session.item, name: 'A "Plan 2026" draft' } },
      '  "plan 2026"  ',
    );

    const [, titleMatch] = title.findAllByType(Text);
    expect(titleMatch.props.children).toBe('"Plan 2026"');
  });

  test.each([
    ['Plan 2026', '"plan 2026"'],
    ['Plan for 2026', 'plan 2026'],
  ])('leaves the conversation title %j plain for query %j', (name, query) => {
    const { title } = render({ ...session, item: { ...session.item, name } }, query);

    expect(title.findAllByType(Text)).toHaveLength(1);
  });

  test('emphasizes quoted terms with repeated spaces in collapsed message snippets', () => {
    const { subtitle } = render(
      { ...message, item: { ...message.item, snippet: 'A native app for the team.' } },
      '"native   app"',
    );

    const [, snippetMatch] = subtitle.findAllByType(Text);
    expect(snippetMatch.props.children).toBe('native app');
  });

  test('renders plain text when no query context is provided', () => {
    const { title, subtitle } = render(message);

    expect(title.props.children).toBe(message.item.sessionTitle);
    expect(subtitle.props.children).toBe(message.item.snippet);
  });
});

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
