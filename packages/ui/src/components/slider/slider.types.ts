export type SliderProps = {
  accessibilityLabel: string;
  disabled?: boolean;
  max?: number;
  maximumValueLabel?: string;
  min?: number;
  minimumValueLabel?: string;
  onValueChange: (value: number) => void;
  step?: number;
  testID?: string;
  value: number;
};
