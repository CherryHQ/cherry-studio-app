/** Receipt membership changes affect filtered history pages and only the affected detail reads. */
export function creationChangePaths(ids: readonly string[]) {
  return ids.length ? ['/creations', ...ids.map((id) => `/creations/${id}`)] : [];
}
