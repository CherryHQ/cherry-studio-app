import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { BottomSheet, Section, SheetContent } from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { useTranslation } from 'react-i18next';

/** Compact More / Exit menu opened from slot 5 (`···`) of the browser bottom toolbar. */
export function BrowserMoreSheet({
  isStartPage,
  onClose,
  onClosed,
  onCloseBrowser,
  onOpenBookmarks,
  onOpenChannels,
  onOpenStartPage,
  open,
}: {
  open: boolean;
  isStartPage: boolean;
  onClose: () => void;
  onClosed: () => void;
  onOpenStartPage: () => void;
  onOpenBookmarks: () => void;
  onOpenChannels: () => void;
  onCloseBrowser: () => void;
}) {
  const { t } = useTranslation();

  return (
    <BottomSheet
      open={open}
      size="content"
      title={t('browser.more.title')}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      onClosed={onClosed}
      testID="browser-more-sheet"
    >
      <SheetContent layout="sections">
        <Section variant="grouped">
          {!isStartPage ? (
            <Section.Item
              label={t('browser.startPage.title')}
              leading={<SparklesIcon />}
              onPress={() => {
                triggerHaptic('selection');
                onClose();
                onOpenStartPage();
              }}
              testID="browser-more-start-page"
            />
          ) : null}
          <Section.Item
            label={t('browser.bookmarks.title')}
            leading={<GlobeIcon />}
            onPress={() => {
              triggerHaptic('selection');
              onClose();
              onOpenBookmarks();
            }}
            testID="browser-more-bookmarks"
          />
          <Section.Item
            label={t('browser.channels.title')}
            leading={<CircleUserRoundIcon />}
            onPress={() => {
              triggerHaptic('selection');
              onClose();
              onOpenChannels();
            }}
            testID="browser-more-channels"
          />
          <Section.Item
            label={t('browser.more.closeBrowser')}
            leading={<XIcon />}
            onPress={() => {
              triggerHaptic('light');
              onClose();
              onCloseBrowser();
            }}
            testID="browser-more-close-browser"
          />
        </Section>
      </SheetContent>
    </BottomSheet>
  );
}
