import { Spinner } from '@cherrystudio/ui/components';
import { AccessibilityInfo, AppState, type AppStateStatus, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CompactionAnchorPart } from '../CompactionAnchorPart';

jest.mock('../../../../../../packages/ui/src/components/loading/spinner', () => ({
  get Spinner() {
    return jest.requireMock('@cherrystudio/ui/components').Spinner;
  },
}));

jest.mock('@cherrystudio/ui/components', () => ({
  TranscriptMarker: jest.requireActual('@cherrystudio/ui/components').TranscriptMarker,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  Spinner: () => null,
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('uniwind', () => ({ useCSSVariable: (tokens: string[]) => tokens }));

test('keeps compaction accessible while only animating active foreground work', async () => {
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const read = Promise.withResolvers<boolean>();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(read.promise);
  let onStateChange: (status: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    onStateChange = listener;
    return { remove: jest.fn() };
  });
  let renderer: ReactTestRenderer;
  const spinners = () => renderer.root.findAllByType(Spinner);
  const marker = () => renderer.root.findAllByType(View).find((view) => view.props.accessible)!;
  try {
    act(() => {
      renderer = create(<CompactionAnchorPart data={{ phase: 'in-loop', status: 'compacting' }} />);
    });
    expect(spinners()).toHaveLength(0);
    expect(marker().props.accessibilityState.busy).toBe(true);
    await act(async () => read.resolve(false));
    expect(spinners()).toHaveLength(1);

    act(() => {
      AppState.currentState = 'background';
      onStateChange('background');
    });
    expect(spinners()).toHaveLength(0);
    expect(marker().props.accessibilityLabel).toBe('chat.compaction.compacting');

    act(() => {
      AppState.currentState = 'active';
      onStateChange('active');
    });
    expect(spinners()).toHaveLength(1);
    act(() =>
      renderer.update(<CompactionAnchorPart data={{ phase: 'in-loop', status: 'done' }} />),
    );
    expect(spinners()).toHaveLength(0);
    expect(marker().props.accessibilityState.busy).toBe(false);
  } finally {
    act(() => renderer?.unmount());
    AppState.currentState = previousState;
    jest.restoreAllMocks();
  }
});
