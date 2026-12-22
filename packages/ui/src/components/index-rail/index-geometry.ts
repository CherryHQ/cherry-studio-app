/** Maps a finger position on the inset rail to a list target. */
export function indexAtPosition(
  position: number,
  railHeight: number,
  itemCount: number,
  railInset = 0,
): number {
  'worklet';
  const trackHeight = railHeight - railInset * 2;
  if (trackHeight <= 0 || itemCount <= 0) {
    return -1;
  }

  const normalizedPosition = Math.min(1, Math.max(0, (position - railInset) / trackHeight));
  return Math.min(itemCount - 1, Math.floor(normalizedPosition * itemCount));
}
