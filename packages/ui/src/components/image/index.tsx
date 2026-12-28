import { Image as ExpoImage } from 'expo-image';
import { withUniwind } from 'uniwind';

export const Image = withUniwind(ExpoImage);

export type { ImageProps, ImageSource } from 'expo-image';
