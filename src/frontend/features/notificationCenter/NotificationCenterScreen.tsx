import BellIcon from '@cherrystudio/app-icons/icons/bell';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { ContentState, DirectoryList, Glyph, Section } from '@cherrystudio/ui/components';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import type { NotificationListItem } from '@/shared/data/api/schemas/notifications';

import { NotificationRow } from './components/NotificationRow';
import { useNotifications } from './hooks/useNotifications';

type Day = { key: string; title: string; data: NotificationListItem[] };

export function NotificationCenterScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { scope, items, loading, refreshing, failed, refresh, markRead } = useNotifications();

  const opened = useRef(false);
  const [now, setNow] = useState(Date.now);
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      if (!opened.current) {
        opened.current = true;
        void refresh();
      }
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') setNow(Date.now());
      });
      return () => subscription.remove();
    }, [refresh]),
  );

  const open = useCallback(
    (id: string) => {
      router.push({ pathname: '/notifications/[id]', params: { id, scope } });
    },
    [router, scope],
  );

  const locale = i18n.resolvedLanguage;
  const time = useMemo(() => new Intl.DateTimeFormat(locale, { timeStyle: 'short' }), [locale]);
  const today = new Date(now).toDateString();
  const sections = useMemo(() => {
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const days: Day[] = [];
    for (const item of items ?? []) {
      const key = new Date(item.createdAt).toDateString();
      const previous = days.at(-1);
      if (previous?.key === key) {
        previous.data.push(item);
      } else {
        const title =
          key === today
            ? t('notificationCenter.today')
            : key === yesterday.toDateString()
              ? t('notificationCenter.yesterday')
              : date.format(item.createdAt);
        days.push({ key, title, data: [item] });
      }
    }
    return days;
  }, [items, locale, now, t, today]);

  const unread = items?.filter((item) => !item.read) ?? [];
  const retry = (
    <DirectoryList.Feedback>
      <ContentState.Error
        title={t('notificationCenter.loadFailed')}
        primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
      />
    </DirectoryList.Feedback>
  );

  return (
    <>
      <RouteHeader
        title={t('notificationCenter.title')}
        rightActions={[
          {
            key: 'notification-center-menu',
            type: 'menu',
            accessibilityLabel: t('common.more'),
            icon: EllipsisIcon,
            nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
            items: [
              {
                id: 'notification-center-mark-all',
                label: t('notificationCenter.markAll'),
                disabled: !unread.some((item) => item.highlighted),
                onPress: () => markRead(unread.map((item) => item.id)),
              },
              {
                id: 'notification-center-refresh',
                label: t('notificationCenter.refresh'),
                disabled: loading || refreshing,
                onPress: () => void refresh(),
              },
            ],
          },
        ]}
      />
      <DirectoryList.Pane catalog>
        <DirectoryList.Catalog<NotificationListItem, Day>
          key={scope}
          sections={sections}
          testID="notification-center-list"
          keyExtractor={(item) => item.id}
          extraData={scope}
          refreshing={refreshing && sections.length > 0}
          onRefresh={() => void refresh()}
          renderSectionHeader={({ section }) => (
            <Section.ListHeader first={section.key === sections[0]?.key}>
              <Section.Header accessibilityRole="header" title={section.title} />
            </Section.ListHeader>
          )}
          renderItem={({ item, index, section }) => (
            <NotificationRow
              item={item}
              first={index === 0}
              last={index === section.data.length - 1}
              onOpen={open}
              time={time.format(item.createdAt)}
            />
          )}
          ListEmptyComponent={
            loading || refreshing ? (
              <DirectoryList.Feedback>
                <ContentState.Loading />
              </DirectoryList.Feedback>
            ) : failed ? (
              retry
            ) : (
              <DirectoryList.Feedback>
                <ContentState.Empty
                  icon={<Glyph icon={BellIcon} size="empty" tone="muted" />}
                  title={t('notificationCenter.empty')}
                />
              </DirectoryList.Feedback>
            )
          }
          ListFooterComponent={sections.length && failed ? retry : null}
        />
      </DirectoryList.Pane>
    </>
  );
}
