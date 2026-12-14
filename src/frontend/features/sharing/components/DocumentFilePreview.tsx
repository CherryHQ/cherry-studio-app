import { ExportPreview } from '@cherrystudio/ui/components';
import { type PropsWithChildren, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

export function DocumentFilePreview({
  children,
  filename,
  messageCount,
  source,
  format,
  bottomInset,
}: PropsWithChildren<{
  filename: string;
  messageCount?: number;
  source: string;
  format: 'html' | 'markdown';
  bottomInset: number;
}>) {
  const { t, i18n } = useTranslation();
  const bytes = useMemo(() => new TextEncoder().encode(source).byteLength, [source]);
  const unit = bytes >= 1_000_000 ? 'MB' : bytes >= 1000 ? 'KB' : 'B';
  const amount = bytes / (unit === 'MB' ? 1_000_000 : unit === 'KB' ? 1000 : 1);
  const size = `${new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 }).format(amount)} ${unit}`;
  const detail =
    messageCount === undefined
      ? size
      : `${t('sharing.messageCount', { count: messageCount })} · ${size}`;
  return (
    <ExportPreview.Source
      filename={filename}
      detail={detail}
      source={source}
      format={format}
      bottomInset={bottomInset}
    >
      {children}
    </ExportPreview.Source>
  );
}
