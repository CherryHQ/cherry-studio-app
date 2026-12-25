import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  isNshTranscriptAvailable,
  OptionPickerBottomSheet,
  Section,
  useToast,
  Typography,
  ThemeChoices,
  Glyph,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { normalizeFontSizeStep } from '@cherrystudio/ui/utils';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import { SettingsScrollPage } from '@/frontend/components/SettingsScrollPage';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import { ThemeMode } from '@/shared/data/preference';

import { useSettingPreferences } from '../hooks/useSettingPreferences';
import { FONT_SIZE_STEP_LABEL_KEYS } from '../utils/fontSizeOptions';
import { AutoCollapseProcessSetting } from './components/AutoCollapseProcessSetting';
import { EnterToSendSetting } from './components/EnterToSendSetting';
import { HapticsSetting } from './components/HapticsSetting';
import { MultiModelCardsSetting } from './components/MultiModelCardsSetting';
import { NshTranscriptSetting } from './components/NshTranscriptSetting';
import { SessionBranchTreeSetting } from './components/SessionBranchTreeSetting';

const themeModes = [ThemeMode.system, ThemeMode.light, ThemeMode.dark] as const;

export function AppearanceSettingsScreen() {
  const { t } = useI18n();
  const { toast } = useToast();
  const router = useRouter();
  const [isLanguagePickerOpen, setIsLanguagePickerOpen] = useState(false);
  const [chatBackground] = usePreference('ui.chat.background');
  const [sidebarBackground] = usePreference('ui.sidebar.background');
  const [fontSizeStep] = usePreference('ui.font_size_step');
  const [isKeepScreenOnEnabled, setIsKeepScreenOnEnabled] = usePreference(
    'app.keep_screen_on.enabled',
  );
  const [isWatermarkEnabled, setIsWatermarkEnabled] = usePreference(
    'file.export.watermark_enabled',
  );
  const normalizedFontSizeStep = normalizeFontSizeStep(fontSizeStep);
  const settingPreferences = useSettingPreferences();
  const languageLabel = settingPreferences.language.options.find(
    (option) => option.value === settingPreferences.language.value,
  )?.label;

  const changeWatermark = (value: boolean) => {
    void setIsWatermarkEnabled(value).catch(() => {
      toast.show({ label: t('settings.exportWatermark.saveFailed'), variant: 'danger' });
    });
  };

  const changeKeepScreenOn = (value: boolean) => {
    void setIsKeepScreenOnEnabled(value).catch(() => {
      toast.show({ label: t('settings.keepScreenOn.saveFailed'), variant: 'danger' });
    });
  };

  return (
    <>
      <SettingsScrollPage gap="section" headerProps={{ title: t('settings.general.title') }}>
        <Section title={t('settings.items.theme')}>
          <Section.Item testID="theme-preview-section-item">
            <ThemeChoices
              options={themeModes}
              accessibilityLabel={t('settings.items.theme')}
              labelFor={(mode) => t(`settings.options.theme.${mode}`)}
              onValueChange={settingPreferences.theme.onValueChange}
              value={settingPreferences.theme.value}
            />
          </Section.Item>
          <Section.Item
            label={t('settings.chatBackground.title')}
            onPress={() => router.push('/settings/chat-background')}
            showChevron
            testID="settings-chat-background"
            trailing={
              <Typography.Description>
                {chatBackground
                  ? t('settings.chatBackground.custom')
                  : t('settings.chatBackground.default')}
              </Typography.Description>
            }
          />
          <Section.Item
            label={t('settings.sidebarBackground.title')}
            onPress={() => router.push('/settings/sidebar-background')}
            showChevron
            testID="settings-sidebar-background"
            trailing={
              <Typography.Description>
                {sidebarBackground?.followsChat
                  ? t('settings.sidebarBackground.follow')
                  : sidebarBackground?.photo
                    ? t('settings.chatBackground.custom')
                    : t('settings.chatBackground.default')}
              </Typography.Description>
            }
          />
        </Section>

        <Section>
          <Section.SelectItem
            label={t('settings.items.appLanguage')}
            onPress={() => setIsLanguagePickerOpen(true)}
            value={languageLabel ?? t('settings.select.placeholder')}
          />
          <Section.Item
            label={t('settings.items.fontSize')}
            onPress={() => router.push('/settings/font-size')}
            trailing={
              <Inline gap="tight">
                <Typography.Body align="right">
                  {t(FONT_SIZE_STEP_LABEL_KEYS[normalizedFontSizeStep])}
                </Typography.Body>
                <Glyph icon={ChevronRightIcon} size="control" tone="muted" />
              </Inline>
            }
          />
        </Section>

        <Section>
          <Section.SwitchItem
            label={t('settings.exportWatermark.title')}
            onValueChange={changeWatermark}
            testID="settings-export-watermark"
            value={isWatermarkEnabled}
          />
          <EnterToSendSetting />
          <HapticsSetting />
          <Section.SwitchItem
            label={t('settings.keepScreenOn.title')}
            onValueChange={changeKeepScreenOn}
            testID="settings-keep-screen-on"
            value={isKeepScreenOnEnabled}
          />
          <MultiModelCardsSetting />
          <SessionBranchTreeSetting />
          <AutoCollapseProcessSetting />
          {isNshTranscriptAvailable ? <NshTranscriptSetting /> : null}
        </Section>
      </SettingsScrollPage>
      <OptionPickerBottomSheet
        onClose={() => setIsLanguagePickerOpen(false)}
        onValueChange={settingPreferences.language.onValueChange}
        open={isLanguagePickerOpen}
        options={settingPreferences.language.options}
        selectedValue={settingPreferences.language.value}
        size="large"
        testID="language-picker"
        title={t('settings.items.appLanguage')}
      />
    </>
  );
}

export { ChatBackgroundScreen, SidebarBackgroundScreen } from './background';
