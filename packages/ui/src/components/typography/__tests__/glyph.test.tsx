import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Glyph } from '../glyph';

function Sample({ className, size }: { className?: string; size?: number | string }) {
  return <View className={className} testID={String(size)} />;
}

describe('Glyph', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => act(() => renderer.unmount()));
  it('preserves an inherited button size when overriding only its tint', () => {
    act(() => {
      renderer = create(
        <Glyph icon={Sample} size="inherit" className="size-5 text-foreground" tone="muted" />,
      );
    });
    expect(renderer.root.findByType(View).props.className).toBe('size-5 text-muted-foreground');
  });
  it('uses the fixed message action width', () => {
    act(() => {
      renderer = create(<Glyph icon={Sample} size="message" tone="success" />);
    });
    expect(renderer.root.findByType(Sample).props).toMatchObject({
      size: 15,
      className: 'text-success',
    });
  });
});
