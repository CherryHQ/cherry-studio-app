import { Button, useAlert } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import type { SshDiagnostics } from '@/shared/data/types/ssh';

export function SshDiagnosticsButton({ diagnostics }: { diagnostics: SshDiagnostics }) {
  const { t } = useI18n();
  const { alert } = useAlert();
  return (
    <Button
      variant="ghost"
      size="sm"
      onPress={() =>
        alert.show({
          title: t('ssh.diagnostics'),
          description: JSON.stringify(diagnostics, null, 2),
        })
      }
    >
      {t('ssh.diagnostics')}
    </Button>
  );
}
