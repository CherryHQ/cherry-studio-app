import CodeXmlIcon from '@cherrystudio/app-icons/icons/code-xml';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import HashIcon from '@cherrystudio/app-icons/icons/hash';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import PresentationIcon from '@cherrystudio/app-icons/icons/presentation';
import { ExportPreview } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

export type ShareFormat = 'original' | 'image' | 'html' | 'markdown' | 'pptx';

const FORMAT_ICONS = {
  original: FileTextIcon,
  image: ImageIcon,
  html: CodeXmlIcon,
  markdown: HashIcon,
  pptx: PresentationIcon,
};

/** Floats over the preview; the sheet owns clearance and the caller owns format state. */
export function ShareFormatTabs({
  formats,
  format,
  disabled,
  onSelect,
}: {
  formats: readonly ShareFormat[];
  format: ShareFormat;
  disabled: boolean;
  onSelect(format: ShareFormat): void;
}) {
  const { t } = useTranslation();
  const label = (value: ShareFormat) =>
    value === 'original'
      ? t('sharing.original')
      : value === 'pptx'
        ? 'PPT'
        : t(`documentExport.formats.${value}`);
  return (
    <ExportPreview.Formats
      label={t('documentExport.format')}
      value={format}
      onValueChange={onSelect}
      disabled={disabled}
      items={formats.map((value) => ({ value, icon: FORMAT_ICONS[value], label: label(value) }))}
    />
  );
}
