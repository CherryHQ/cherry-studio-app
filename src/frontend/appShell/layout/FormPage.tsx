import { KeyboardForm, type KeyboardFormProps } from '@cherrystudio/ui/layout';
import { useHeaderHeight } from 'expo-router/react-navigation';

export type FormPageProps = Omit<KeyboardFormProps, 'headerHeight'>;

/** The navigation host is the source of the keyboard offset. */
export function FormPage(props: FormPageProps) {
  const headerHeight = useHeaderHeight();
  return <KeyboardForm {...props} headerHeight={headerHeight} />;
}
