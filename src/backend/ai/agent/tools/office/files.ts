import { hashLocalFile } from '@/backend/services/file/hash';
import { prepareEmbeddedImage } from '@/backend/services/file/importFile/normalization';

import { managedFiles } from '../file/managedFiles';
import type { OfficeFiles } from './resources';

export const officeFiles: OfficeFiles = {
  ...managedFiles,
  hash: hashLocalFile,
  async prepareImage(file) {
    const uri = managedFiles.localUri(file);
    return uri
      ? prepareEmbeddedImage({ uri, mediaType: file.mediaType, name: file.name })
      : undefined;
  },
};
