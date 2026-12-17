import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';

import type { ChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { createReadyAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import type { FileModule } from '@/shared/contracts/file';
import type { MiniAppDetail } from '@/shared/contracts/miniApps';

const MAX_INLINE_EDIT_HTML_CHARS = 12_000;

export async function prepareMiniAppEdit(
  { app, html }: MiniAppDetail,
  prompt: string,
  files: Pick<FileModule, 'createInternalEntry'>,
): Promise<ChatComposerHandoff> {
  if (html.length <= MAX_INLINE_EDIT_HTML_CHARS) {
    return { draft: `${prompt}\n\n${createCodeBlockMarkdown(html, 'html')}\n\n`, attachments: [] };
  }

  // The installed version may differ from the source file or have no library entry at all.
  const temporary = new File(Paths.cache, `mini-app-${randomUUID()}.html`);
  try {
    await temporary.write(html);
    const file = await files.createInternalEntry({
      uri: temporary.uri,
      name: `mini-app-v${app.currentVersion}.html`,
      mediaType: 'text/html',
    });
    return {
      draft: prompt + '\n\n',
      attachments: [createReadyAttachmentDraft(file, file.entry.id)],
    };
  } finally {
    if (temporary.exists) temporary.delete();
  }
}
