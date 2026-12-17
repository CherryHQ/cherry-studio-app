import type { BrowserBookmark } from '@cherrystudio/agent-browser';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import { Badge, BottomSheet, Button, Section, SheetContent } from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

export function BrowserBookmarksSheet({
  bookmarks,
  currentTitle,
  currentUrl,
  onAddCurrent,
  onClose,
  onOpenBookmark,
  onRemoveBookmark,
  open,
}: {
  open: boolean;
  bookmarks: readonly BrowserBookmark[];
  currentUrl: string;
  currentTitle: string;
  onClose: () => void;
  onOpenBookmark: (bookmark: BrowserBookmark) => void;
  onAddCurrent: (title: string, url: string) => void;
  onRemoveBookmark: (id: string) => void;
}) {
  const { t } = useTranslation();

  const grouped = useMemo(() => {
    const creator = bookmarks.filter((item) => item.category === 'creator');
    const social = bookmarks.filter((item) => item.category === 'social');
    const custom = bookmarks.filter((item) => item.category === 'custom');
    return { creator, social, custom };
  }, [bookmarks]);

  const isCurrentBookmarked = useMemo(
    () => bookmarks.some((item) => item.url === currentUrl),
    [bookmarks, currentUrl],
  );

  return (
    <BottomSheet
      open={open}
      size="large"
      title={t('browser.bookmarks.title')}
      closeAction={{ accessibilityLabel: t('common.close') }}
      onClose={onClose}
      testID="browser-bookmarks-sheet"
      footer={
        <PageContainer gutter="default">
          <Button
            disabled={isCurrentBookmarked || !currentUrl}
            icon={<PlusIcon />}
            onPress={() => {
              triggerHaptic('success');
              onAddCurrent(currentTitle || currentUrl, currentUrl);
            }}
            size="lg"
            variant="secondary"
            testID="browser-bookmark-add-current"
          >
            {isCurrentBookmarked
              ? t('browser.bookmarks.alreadySaved')
              : t('browser.bookmarks.saveCurrent')}
          </Button>
        </PageContainer>
      }
    >
      <SheetContent layout="sections">
        {grouped.custom.length > 0 ? (
          <Section title={t('browser.bookmarks.customSection')} variant="grouped">
            {grouped.custom.map((bookmark) => (
              <Section.Item
                key={bookmark.id}
                label={bookmark.title}
                description={bookmark.url}
                leading={<GlobeIcon />}
                onPress={() => {
                  triggerHaptic('selection');
                  onOpenBookmark(bookmark);
                  onClose();
                }}
                trailing={
                  <Button
                    accessibilityLabel={t('common.delete')}
                    icon={<Trash2Icon />}
                    onPress={() => {
                      triggerHaptic('selection');
                      onRemoveBookmark(bookmark.id);
                    }}
                    size="xs"
                    variant="ghost"
                  />
                }
              />
            ))}
          </Section>
        ) : null}

        <Section title={t('browser.bookmarks.creatorPortalsSection')} variant="grouped">
          {grouped.creator.map((bookmark) => (
            <Section.Item
              key={bookmark.id}
              label={bookmark.title}
              description={bookmark.url}
              leading={<MonitorIcon />}
              onPress={() => {
                triggerHaptic('selection');
                onOpenBookmark(bookmark);
                onClose();
              }}
              trailing={<Badge label={t('browser.ua.desktopShort')} tone="neutral" />}
              testID={`browser-bookmark-${bookmark.id}`}
            />
          ))}
        </Section>

        <Section title={t('browser.bookmarks.socialChannelsSection')} variant="grouped">
          {grouped.social.map((bookmark) => (
            <Section.Item
              key={bookmark.id}
              label={bookmark.title}
              description={bookmark.url}
              leading={<GlobeIcon />}
              onPress={() => {
                triggerHaptic('selection');
                onOpenBookmark(bookmark);
                onClose();
              }}
              trailing={
                bookmark.preferredUaMode === 'desktop' ? (
                  <Inline gap="tight">
                    <Badge label={t('browser.ua.desktopShort')} tone="neutral" />
                  </Inline>
                ) : undefined
              }
              testID={`browser-bookmark-${bookmark.id}`}
            />
          ))}
        </Section>
      </SheetContent>
    </BottomSheet>
  );
}
