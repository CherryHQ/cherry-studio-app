import { OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { usePreference } from '@/frontend/data';
import {
  normalizeOcrEngine,
  OCR_ENGINE_DEFINITIONS,
  OCR_ENGINES,
  type OcrEngine,
} from '@/shared/contracts/fileAttachment';

import { BuiltinToolPage } from './components/BuiltinToolPage';
import { DocumentParserSetting } from './components/DocumentParserSetting';

export function DocumentParserToolScreen() {
  return (
    <BuiltinToolPage toolId="documentParser">
      <Section>
        <DocumentParserSetting />
      </Section>
    </BuiltinToolPage>
  );
}

export function OcrToolScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [engine, setEngine] = usePreference('file.ocr.engine');
  const [open, setOpen] = useState(false);
  const optionMetadata: Record<OcrEngine, { label: string; description: string }> = {
    local: {
      label: t('plugins.builtinTools.ocr.local'),
      description: t('plugins.builtinTools.ocr.localDescription'),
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
