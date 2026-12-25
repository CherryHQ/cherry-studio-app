import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StartupFailureScreen } from '../StartupFailureScreen';

jest.mock('@/frontend/appShell/startup', () => ({
  useStartupReadyAfterFrames: () => () => {},
}));

jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({ ready: false, t: (key: string) => key }),
}));

jest.mock('../RecoveryScreen', () => {
  const { Text: MockText } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    RecoveryScreen: ({
      title,
      description,
      secondaryAction,
      diagnosticsAction,
    }: {
      title: string;
      description: string;
      secondaryAction?: { label: string; onPress: () => void };
      diagnosticsAction?: { actionLabel: string };
    }) => (
      <>
        <MockText>{`title:${title}`}</MockText>
        <MockText>{`description:${description}`}</MockText>
        {secondaryAction && <MockText>{`secondary:${secondaryAction.label}`}</MockText>}
        {diagnosticsAction && <MockText>{`diagnostics:${diagnosticsAction.actionLabel}`}</MockText>}
      </>
    ),
  };
});

function renderedTexts(renderer: ReactTestRenderer): string[] {
  return renderer.root.findAllByType(Text).map((node) => String(node.props.children));
}

describe('StartupFailureScreen copy prioritization', () => {
  test('prefers disk-full messaging while retaining sign-out for enterprise profiles', async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(
        <StartupFailureScreen
          error={new Error('SQLITE_FULL: database or disk is full')}
          onRetry={jest.fn()}
          onSignOut={jest.fn()}
        />,
      );
    });

    expect(renderedTexts(renderer!)).toEqual([
      'title:Not enough storage space',
      'description:Your device ran out of storage while updating Cherry Studio. Free up some space and try again.',
      'secondary:Sign out',
    ]);
    await act(async () => renderer?.unmount());
  });

  test('shows enterprise connectivity messaging for non-storage errors when sign-out is available', async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(
        <StartupFailureScreen
          error={new Error('Network request failed')}
          onRetry={jest.fn()}
          onSignOut={jest.fn()}
        />,
      );
    });

    expect(renderedTexts(renderer!)).toEqual([
      "title:Couldn't reach your organization",
      'description:The first visit needs a connection to load your organization’s configuration. Check your network and try again, or sign out.',
      'secondary:Sign out',
    ]);
    await act(async () => renderer?.unmount());
  });

  test('distinguishes storage exhaustion from generic startup failure on local profiles', async () => {
    let fullRenderer: ReactTestRenderer | undefined;
    await act(async () => {
      fullRenderer = create(
        <StartupFailureScreen
          error={new Error('outer', { cause: Object.assign(new Error('io'), { code: 'ENOSPC' }) })}
          onRetry={jest.fn()}
        />,
      );
    });
    expect(renderedTexts(fullRenderer!)).toEqual([
      'title:Not enough storage space',
      'description:Your device ran out of storage while updating Cherry Studio. Free up some space and try again.',
    ]);
    await act(async () => fullRenderer?.unmount());

    let genericRenderer: ReactTestRenderer | undefined;
    await act(async () => {
      genericRenderer = create(
        <StartupFailureScreen error={new Error('unexpected failure')} onRetry={jest.fn()} />,
      );
    });
    expect(renderedTexts(genericRenderer!)).toEqual([
      "title:Cherry Studio couldn't start",
      'description:Something stopped the app from starting. Try again. If this keeps happening, close Cherry Studio completely and reopen it.',
    ]);
    await act(async () => genericRenderer?.unmount());
  });

  test('exposes fallback diagnostic log upload action when onReportDiagnostics is provided', async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(
        <StartupFailureScreen
          error={new Error('boot failure')}
          onReportDiagnostics={jest.fn(async () => ({
            status: 'uploaded' as const,
            reportId: 'rep-1',
          }))}
          onRetry={jest.fn()}
        />,
      );
    });
    expect(renderedTexts(renderer!)).toContain('diagnostics:Upload diagnostic logs');
    await act(async () => renderer?.unmount());
  });
});
