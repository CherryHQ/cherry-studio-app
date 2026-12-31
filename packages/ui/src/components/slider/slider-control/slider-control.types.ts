import type { StyleProp, ViewStyle } from 'react-native';

import type { SliderProps } from '../slider.types';

export type SliderControlProps = Omit<SliderProps, 'maximumValueLabel' | 'minimumValueLabel'> & {
  style?: StyleProp<ViewStyle>;
};
