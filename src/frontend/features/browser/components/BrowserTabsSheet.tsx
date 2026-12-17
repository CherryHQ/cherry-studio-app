import type { BrowserTab } from '@cherrystudio/agent-browser';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Badge, BottomSheet, Button, Section, SheetContent } from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

export function BrowserTabsSheet({
  activeTabId,
  onClose,
  onCloseTab,
  onNewTab,
  onSelectTab,
  open,
  tabs,
}: {
  open: boolean;
  tabs: readonly BrowserTab[];
  activeTabId: string;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
}) {
  const { t } = useTranslation();

  return (
    <BottomSheet
      open={open}
      size="medium"
      title={t('browser.tabs.title', { count: tabs.length })}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      testID="browser-tabs-sheet"
      footer={
        <PageContainer gutter="default">
          <Button
            icon={<PlusIcon />}
            onPress={() => {
              triggerHaptic('light');
              onNewTab();
              onClose();
            }}
            size="lg"
            testID="browser-tabs-new-button"
          >
            {t('browser.tabs.newTab')}
          </Button>
        </PageContainer>
      }
    >
      <SheetContent layout="sections">
        <Section variant="grouped">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <Section.Item
                key={tab.id}
                label={tab.title || tab.url}
                description={tab.url}
                leading={<GlobeIcon />}
                onPress={() => {
                  triggerHaptic('selection');
                  onSelectTab(tab.id);
                  onClose();
                }}
                testID={`browser-tab-row-${tab.id}`}
                trailing={
                  <Inline gap="compact">
                    {isActive ? <Badge label={t('browser.tabs.active')} tone="positive" /> : null}
                    <Button
                      accessibilityLabel={t('browser.tabs.closeTab')}
                      icon={<XIcon />}
                      onPress={() => {
                        triggerHaptic('selection');
                        onCloseTab(tab.id);
                      }}
                      size="xs"
                      variant="ghost"
                      testID={`browser-tab-close-${tab.id}`}
                    />
                  </Inline>
                }
              />
            );
          })}
        </Section>
      </SheetContent>
    </BottomSheet>
  );
}
