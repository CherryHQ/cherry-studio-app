export const jobQueryKeys = {
  videoReview: (id: string) => ['video-review', id] as const,
  all: () => ['/jobs'] as const,
  detail: (jobId: string) => [`/jobs/${jobId}`] as const,
};
