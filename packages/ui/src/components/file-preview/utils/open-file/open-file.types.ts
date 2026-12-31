import type {
  FilePreviewFile,
  FilePreviewLabels,
} from '@ui/components/file-preview/file-preview.types';

export type OpenFilePreviewInput = {
  file: FilePreviewFile;
  labels: FilePreviewLabels;
};
