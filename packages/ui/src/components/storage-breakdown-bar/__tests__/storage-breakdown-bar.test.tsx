import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  computeSegmentShares,
  StorageBreakdownBar,
  type StorageBreakdownSegment,
} from '../storage-breakdown-bar';

jest.mock('../../loading/spinner/spinner-control/spinner-control', () => ({
  SpinnerControl: (props: object) => jest.requireActual('react').createElement('Activity', props),
}));

const SAMPLE_SEGMENTS: StorageBreakdownSegment[] = [
  {
    id: 'conversations',
    label: 'Conversations',
    value: 120,
    formattedValue: '120 MB',
    tone: 'chart-1',
  },
  {
    id: 'files',
    label: 'Files',
    value: 280,
    formattedValue: '280 MB',
    tone: 'chart-2',
  },
  {
    id: 'voiceModels',
    label: 'Voice Models',
    value: 240,
    formattedValue: '240 MB',
    tone: 'chart-3',
  },
  {
    id: 'miniApps',
    label: 'Mini Apps',
    value: 0,
    formattedValue: '0 B',
    tone: 'chart-4',
  },
  {
    id: 'browserData',
    label: 'Browser Data',
    value: 2,
    formattedValue: '2 MB',
    tone: 'warning',
  },
  {
    id: 'tempCache',
    label: 'Temporary Cache',
    value: 60,
    formattedValue: '60 MB',
    tone: 'chart-5',
  },
];

describe('StorageBreakdownBar', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function render(node: React.ReactElement) {
    act(() => {
      renderer = create(node);
    });
    return renderer!;
  }

  test('computeSegmentShares omits zero values and guarantees a visible floor for tiny non-zero segments', () => {
    const shares = computeSegmentShares(SAMPLE_SEGMENTS);
    expect(shares.map((item) => item.id)).toEqual([
      'conversations',
      'files',
      'voiceModels',
      'browserData',
      'tempCache',
    ]);
    const browserShare = shares.find((item) => item.id === 'browserData');
    expect(browserShare?.share).toBeCloseTo(0.025, 5);
    const totalShare = shares.reduce((sum, item) => sum + item.share, 0);
    expect(totalShare).toBeCloseTo(1, 5);

    expect(
      computeSegmentShares([
        { id: 'empty', tone: 'chart-1', value: 0 },
        { id: 'invalid', tone: 'chart-2', value: Number.NaN },
      ]),
    ).toEqual([]);
  });

  test('renders proportional segments with semantic design-token classes and accessible legend rows', () => {
    const tree = render(
      <StorageBreakdownBar
        accessibilityLabel="Local storage total 702 MB"
        segments={SAMPLE_SEGMENTS}
        testID="storage-bar"
        totalLabel="Total used"
        totalValue="702 MB"
      />,
    );

    const track = tree.root.findByProps({ testID: 'storage-bar-track' });
    expect(track.props.accessibilityRole).toBe('summary');
    expect(track.props.accessibilityLabel).toBe('Local storage total 702 MB');
    expect(track.props.className).toContain('bg-secondary');
    expect(track.props.className).toContain('rounded-full');

    expect(
      tree.root.findByProps({ testID: 'storage-breakdown-segment-conversations' }).props.className,
    ).toBe('bg-chart-1');
    expect(
      tree.root.findByProps({ testID: 'storage-breakdown-segment-files' }).props.className,
    ).toBe('bg-chart-2');
    expect(
      tree.root.findByProps({ testID: 'storage-breakdown-segment-voiceModels' }).props.className,
    ).toBe('bg-chart-3');
    expect(
      tree.root.findByProps({ testID: 'storage-breakdown-segment-browserData' }).props.className,
    ).toBe('bg-warning');
    expect(
      tree.root.findByProps({ testID: 'storage-breakdown-segment-tempCache' }).props.className,
    ).toBe('bg-chart-5');
    // Zero-byte Mini Apps segment is omitted from the segmented bar track, but kept in legend.
    expect(tree.root.findAllByProps({ testID: 'storage-breakdown-segment-miniApps' })).toHaveLength(
      0,
    );
    const miniAppsLegend = tree.root.findByProps({ testID: 'storage-breakdown-legend-miniApps' });
    expect(miniAppsLegend.props.accessibilityLabel).toBe('Mini Apps: 0 B');

    expect(tree.root.findByProps({ testID: 'storage-bar-total' }).props.children).toBe('702 MB');
  });

  test('renders empty and loading states cleanly and supports hiding legend when parent renders rows', () => {
    const emptyTree = render(
      <StorageBreakdownBar
        emptyLabel="No local storage used yet."
        segments={SAMPLE_SEGMENTS.map((segment) => ({
          ...segment,
          value: 0,
          formattedValue: '0 B',
        }))}
        showLegend={false}
        totalLabel="Total used"
        totalValue="0 B"
      />,
    );

    expect(emptyTree.root.findByProps({ testID: 'storage-breakdown-empty' }).props.children).toBe(
      'No local storage used yet.',
    );
    expect(emptyTree.root.findAllByProps({ testID: 'storage-breakdown-legend' })).toHaveLength(0);

    const loadingTree = render(
      <StorageBreakdownBar
        loading
        loadingLabel="Calculating…"
        segments={SAMPLE_SEGMENTS}
        totalLabel="Total used"
        totalValue="0 B"
      />,
    );

    const track = loadingTree.root.findByProps({ testID: 'storage-breakdown-track' });
    expect(track.props.accessibilityRole).toBe('progressbar');
    expect(track.props.accessibilityLabel).toBe('Calculating…');
    expect(
      loadingTree.root.findAllByProps({ testID: 'storage-breakdown-segment-conversations' }),
    ).toHaveLength(0);
    expect(loadingTree.root.findAllByType(Text).map((node) => node.props.children)).toContain(
      'Calculating…',
    );
  });

  test('exposes StorageBreakdownBar.Swatch with semantic token fills', () => {
    const tree = render(<StorageBreakdownBar.Swatch testID="swatch-cache" tone="chart-5" />);
    const swatch = tree.root.find(
      (node) => node.type === View && node.props.testID === 'swatch-cache',
    );
    expect(swatch.props.className).toContain('bg-chart-5');
    expect(swatch.props.className).toContain('rounded-full');
  });
});
