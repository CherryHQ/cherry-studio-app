/** Safe, actionable file errors that can be returned to the model. */
export class FileOperationError extends Error {
  override readonly name = 'FileOperationError';
}
