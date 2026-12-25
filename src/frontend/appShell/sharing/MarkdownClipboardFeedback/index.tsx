import { useToast } from '@cherrystudio/ui/shell';
import { useEffect } from 'react';
import { DeviceEventEmitter, Platform } from 'react-native';

import { useI18n } from '@/frontend/i18n';

/** One listener for all native Markdown selections. The event carries no clipboard content. */
export function MarkdownClipboardFeedback() {
  const { toast } = useToast();
  const { t } = useI18n();
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = DeviceEventEmitter.addListener(
      'enrichedMarkdownClipboardWriteFailed',
      () => {
        toast.show({ label: t('chat.tool.copyFailed'), variant: 'danger' });
      },
    );
    return () => subscription.remove();
  }, [t, toast]);
  return null;
}
