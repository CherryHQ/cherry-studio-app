export type ImageCropPreviewProps = {
  matrix: number[];
  onError: () => void;
  onReadyChange?: (isReady: boolean) => void;
  scale: number;
  source: { uri: string; width: number; height: number };
};
