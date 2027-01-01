import { OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { useBackendModule, usePreference } from '@/frontend/data';
import { useI18n, type Translate } from '@/frontend/i18n';
import type { FileOcrCapabilities } from '@/shared/contracts/file';
import {
  normalizeOcrEngine,
  OCR_ENGINE_DEFINITIONS,
  OCR_ENGINES,
  type OcrEngine,
} from '@/shared/contracts/fileAttachment';

import { BuiltinToolPage } from '../components/BuiltinToolPage';
import { DocumentParserSetting } from '../components/DocumentParserSetting';

export function DocumentParserToolScreen() {
  return (
    <BuiltinToolPage toolId="documentParser">
      <Section>
        <DocumentParserSetting />
      </Section>
    </BuiltinToolPage>
  );
}

function describeLocalOcrSupport(capabilities: FileOcrCapabilities, t: Translate): string {
  if (!capabilities.available) return t('plugins.builtinTools.ocr.localUnavailable');
  if (!capabilities.supportsLanguage) return t('plugins.builtinTools.ocr.localLanguageUnsupported');
  if (capabilities.engine === 'apple-vision') {
    return capabilities.supportsDocumentStructure
      ? t('plugins.builtinTools.ocr.appleVisionStructured')
      : t('plugins.builtinTools.ocr.appleVision');
  }
  if (capabilities.engine === 'mlkit-bundled') return t('plugins.builtinTools.ocr.mlkitBundled');
  return t('plugins.builtinTools.ocr.localDescription');
}

export function OcrToolScreen() {
  const { locale, t } = useI18n();
  const { toast } = useToast();
  const file = useBackendModule('file');
  const [engine, setEngine] = usePreference('file.ocr.engine');
  const [open, setOpen] = useState(false);
  const capabilities = file.getOcrCapabilities(locale);
  const localSupportDescription = describeLocalOcrSupport(capabilities, t);
  const optionMetadata: Record<OcrEngine, { label: string; description: string }> = {
    local: {
      label: t('plugins.builtinTools.ocr.local'),
      description:
        !capabilities.available || !capabilities.supportsLanguage
          ? localSupportDescription
          : t('plugins.builtinTools.ocr.localDescription'),
    },
    deepseek: {
      label: 'DeepSeek',
      description: t('plugins.builtinTools.ocr.deepseekDescription'),
    },
  };
  const options = OCR_ENGINES.map((value) => ({ value, ...optionMetadata[value] }));
  const normalizedEngine = normalizeOcrEngine(engine);
  const engineDefinition = OCR_ENGINE_DEFINITIONS[normalizedEngine];
  return (
    <BuiltinToolPage toolId="ocr">
      <Section>
        <Section.SelectItem
          label={t('plugins.builtinTools.ocr.engine')}
          onPress={() => setOpen(true)}
          testID="settings-ocr-engine"
          value={options.find((option) => option.value === normalizedEngine)?.label}
        />
        {normalizedEngine === 'local' ? (
          <Section.Item
            description={localSupportDescription}
            label={t('plugins.builtinTools.ocr.deviceSupport')}
            testID="settings-ocr-capabilities"
          />
        ) : null}
        {'providerId' in engineDefinition && engineDefinition.providerId === 'deepseek' ? (
          <ProviderCredentialsLink providerId="deepseek" providerName="DeepSeek" />
        ) : null}
      </Section>
      <OptionPickerBottomSheet<OcrEngine>
        onClose={() => setOpen(false)}
        onValueChange={(value) => {
          void setEngine(value).catch(() =>
            toast.show({ label: t('plugins.builtinTools.ocr.saveFailed'), variant: 'danger' }),
          );
        }}
        open={open}
        options={options}
        selectedValue={normalizedEngine}
        size="compact"
        title={t('plugins.builtinTools.ocr.engine')}
      />
    </BuiltinToolPage>
  );
}
