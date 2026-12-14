import type { ReactTestRenderer } from 'react-test-renderer';

// A composite and its native control can share a testID. Exercise the innermost press handler.
export function findPressTarget(renderer: ReactTestRenderer, testID: string) {
  const target = renderer.root
    .findAllByProps({ testID })
    .findLast((node) => typeof node.props.onPress === 'function');
  if (!target) throw new Error(`No press handler found for ${testID}`);
  return target;
}
