import {
  BottomSheet,
  type SearchablePickerSheetProps,
  useSearchablePickerSheet,
} from '@cherrystudio/ui/components';

export function ModelPickerSheet(props: Omit<SearchablePickerSheetProps, 'testID'>) {
  const sheet = useSearchablePickerSheet({ ...props, testID: 'model-picker' });
  return sheet ? <BottomSheet {...sheet} /> : null;
}
