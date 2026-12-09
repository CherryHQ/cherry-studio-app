import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type ApprovalVisualDecorationProps,
  VisualThemeActivityProvider,
  type VisualThemePack,
  VisualThemeProvider,
} from '../../../visual-theme-contract';
import { VisualAttentionFrame } from '../visual-attention-frame';

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'dark' }),
}));

function MockApprovalDecoration(props: ApprovalVisualDecorationProps) {
  return (
    <View testID={`decor-${props.attentionVariant}-${props.colorScheme}-${String(props.paused)}`} />
  );
}

const gpuPack: VisualThemePack = {
  id: 'living-light',
  surfaces: {
    approval: MockApprovalDecoration,
  },
};

let renderer: ReactTestRenderer | undefined;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

test('renders null under default theme, bounds sheet height to top rim, and inherits VisualThemeActivityProvider pause', () => {
  act(() => {
    renderer = create(
      <VisualAttentionFrame attentionVariant="approval" testID="frame" topCornerRadius={32} />,
    );
  });
  expect(renderer!.root.findAllByType(View)).toHaveLength(0);

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={gpuPack}>
        <VisualAttentionFrame attentionVariant="approval" testID="frame" topCornerRadius={32} />
      </VisualThemeProvider>,
    );
  });
  const frames = renderer!.root.findAllByType(View).filter((node) => node.props.testID === 'frame');
  expect(frames).toHaveLength(1);
  expect(frames[0].props.style).toEqual([
    { left: -16, position: 'absolute', right: -16, top: -16 },
    { height: 96 },
  ]);
  expect(
    renderer!.root
      .findAllByType(View)
      .filter((node) => node.props.testID === 'decor-approval-dark-false'),
  ).toHaveLength(1);

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={gpuPack}>
        <VisualThemeActivityProvider paused>
          <VisualAttentionFrame attentionVariant="approval" testID="frame" topCornerRadius={32} />
        </VisualThemeActivityProvider>
      </VisualThemeProvider>,
    );
  });
  expect(
    renderer!.root
      .findAllByType(View)
      .filter((node) => node.props.testID === 'decor-approval-dark-true'),
  ).toHaveLength(1);

  act(() => {
    renderer!.update(
      <VisualThemeProvider pack={gpuPack} reducedMotion>
        <VisualAttentionFrame attentionVariant="approval" testID="frame" topCornerRadius={32} />
      </VisualThemeProvider>,
    );
  });
  expect(renderer!.root.findAllByType(View)).toHaveLength(0);
});
