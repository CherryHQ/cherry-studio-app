export function fileDisplayStem(filename: string): string {
  const extensionIndex = filename.lastIndexOf('.');
  return extensionIndex > 0 ? filename.slice(0, extensionIndex) : filename;
}

export function attachmentDescription(category: string, extension?: string) {
  return extension ? category + ' · ' + extension : category;
}
