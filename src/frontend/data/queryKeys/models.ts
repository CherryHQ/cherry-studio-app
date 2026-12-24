export const modelQueryKeys = {
  setup: (providerId: string) => ['onboarding-models', providerId] as const,
  detail: (modelId: string) => [`/models/${modelId}`] as const,
  // Data API drops empty query parameters, so the path alone covers every list variant.
  list: () => ['/models'] as const,
};
