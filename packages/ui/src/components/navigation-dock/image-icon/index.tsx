import { Image } from 'expo-image';

/** Rounded artwork icon rendered inside a navigation dock or drag pill slot. */
export function DockImageIcon({ size, uri }: { size: number; uri: string }) {
  return (
    <Image
      contentFit="cover"
      source={{ uri }}
      style={{
        borderRadius: Math.round(size * 0.25),
        height: size,
        width: size,
      }}
    />
  );
}
