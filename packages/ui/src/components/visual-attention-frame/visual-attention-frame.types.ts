export type VisualAttentionFrameProps = {
  attentionVariant: 'approval' | 'question' | 'collapsed';
  isSubmitting?: boolean;
  paused?: boolean;
  testID?: string;
  topCornerRadius: number;
};
