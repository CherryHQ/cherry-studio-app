import { useThemeColor } from '../../../utils/use-theme-color';
import { SpinnerControl } from './spinner-control';
import type { SpinnerProps } from './spinner.types';

export type { SpinnerColor, SpinnerProps, SpinnerSize } from './spinner.types';

function ForegroundSpinner(props: SpinnerProps) {
  const foreground = useThemeColor('foreground');
  return <SpinnerControl {...props} color={foreground} />;
}

export function Spinner(props: SpinnerProps) {
  return props.color === 'foreground' ? (
    <ForegroundSpinner {...props} />
  ) : (
    <SpinnerControl {...props} />
  );
}
