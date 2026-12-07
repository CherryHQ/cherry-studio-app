import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useToolGroupActivity } from '../useToolGroupActivity';

function Activity({
  activity,
  toolName,
  running = true,
}: {
  activity: string;
  toolName?: string;
  running?: boolean;
}) {
  const visibleActivity = useToolGroupActivity(activity, toolName, running);
  return <Text>{`${visibleActivity.toolName ?? 'none'}:${visibleActivity.title}`}</Text>;
}

describe('useToolGroupActivity', () => {
  let renderer: ReactTestRenderer;
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('coalesces rapid calls to the latest activity without flashing each intermediate label', () => {
    act(() => {
      renderer = create(<Activity activity="Read" toolName="read_file" />);
    });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    act(() => renderer.update(<Activity activity="Search" toolName="web_search" />));
    expect(renderer.root.findByType(Text).props.children).toBe('read_file:Read');
    act(() => {
      jest.advanceTimersByTime(300);
    });
    act(() => renderer.update(<Activity activity="Edit" toolName="edit_file" />));
    act(() => {
      jest.advanceTimersByTime(599);
    });
    expect(renderer.root.findByType(Text).props.children).toBe('read_file:Read');
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(renderer.root.findByType(Text).props.children).toBe('edit_file:Edit');
  });

  it('shows urgent or settled labels immediately and never replays a pending activity', () => {
    act(() => {
      renderer = create(<Activity activity="Read" toolName="read_file" />);
    });
    act(() => renderer.update(<Activity activity="Search" toolName="web_search" />));
    act(() =>
      renderer.update(
        <Activity activity="Approval required" toolName="write_file" running={false} />,
      ),
    );
    expect(renderer.root.findByType(Text).props.children).toBe('write_file:Approval required');
    act(() => {
      jest.advanceTimersByTime(1200);
    });
    expect(renderer.root.findByType(Text).props.children).toBe('write_file:Approval required');
    act(() => renderer.unmount());
    expect(jest.getTimerCount()).toBe(0);
  });
});
