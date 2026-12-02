export type ImageCropPreviewProps = {
  matrix: number[];
  onError: () => void;
  scale: number;
  source: { uri: string; width: number; height: number };
};
