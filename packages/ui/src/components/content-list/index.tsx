import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Children, createContext, use, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { useMessageListDisclosureToggle } from '../../layout/message-list-disclosure';
import { Button } from '../button';
import { Typography } from '../typography';
import { FirstLine } from '../typography/first-line';

export type ContentListProps = {
  children: ReactNode;
  marker?: 'none' | 'bullet' | 'number';
  preview?: { count: number; expandLabel: string; collapseLabel: string };
};

const MarkerContext = createContext<ContentListProps['marker']>('none');

/** Short, in-flow lists share the surrounding reader's scroll and text size. */
function ContentListRoot({ children, marker = 'none', preview }: ContentListProps) {
  const [expanded, setExpanded] = useState(false);
  const preserve = useMessageListDisclosureToggle();
  const items = Children.toArray(children);
  const Chevron = expanded ? ChevronUpIcon : ChevronDownIcon;
  const fold =
    preview && Number.isInteger(preview.count) && preview.count > 0 && preview.count < items.length
      ? { count: preview.count, label: expanded ? preview.collapseLabel : preview.expandLabel }
      : undefined;
  if (!items.length) return null;
  return (
    <ContentStack gap="compact">
      <MarkerContext value={marker}>
        <ContentStack role="list" gap="item">
          {Children.map(fold && !expanded ? items.slice(0, fold.count) : items, (item, index) => (
            <Inline role="listitem" align="start" gap="compact">
              {marker !== 'none' ? (
                <FirstLine role="body">
                  <Typography.Caption format="numeric" accessible={marker === 'number'}>
                    {marker === 'number' ? String(index + 1) + '.' : '•'}
                  </Typography.Caption>
                </FirstLine>
              ) : null}
              <ContentStack size="remaining">
                {typeof item === 'string' || typeof item === 'number' ? (
                  <Typography.Body>{item}</Typography.Body>
                ) : (
                  item
                )}
              </ContentStack>
            </Inline>
          ))}
        </ContentStack>
      </MarkerContext>
      {fold ? (
        <Inline>
          <Button
            variant="ghost"
            size="inline"
            touchTarget="compact"
            accessibilityLabel={fold.label}
            accessibilityState={{ expanded }}
            onPress={() => {
              preserve();
              setExpanded((current) => !current);
            }}
          >
            <Typography.Description>{fold.label}</Typography.Description>
            <Chevron className="size-3.5 text-muted-foreground" accessible={false} />
          </Button>
        </Inline>
      ) : null}
    </ContentStack>
  );
}

export type ContentListItemProps = {
  title: string;
  description?: string;
  leading?: ReactNode;
  value?: string;
  children?: ReactNode;
};

function Item({ title, description, leading, value, children }: ContentListItemProps) {
  const marker = use(MarkerContext);
  return (
    <Inline align="start" gap="compact">
      {marker === 'none' && leading ? <FirstLine role="body">{leading}</FirstLine> : null}
      <Inline wrap size="remaining" align="start" justify="between" gap="compact">
        <View className="max-w-full grow basis-36 gap-0.5">
          <Typography.Body emphasis="medium">{title}</Typography.Body>
          {description ? <Typography.Description>{description}</Typography.Description> : null}
        </View>
        {value || children ? (
          <ContentStack size="contained" align="end" gap="detail">
            {value ? (
              <Typography.Body format="numeric" emphasis="medium">
                {value}
              </Typography.Body>
            ) : null}
            {children}
          </ContentStack>
        ) : null}
      </Inline>
    </Inline>
  );
}

export const ContentList = Object.assign(ContentListRoot, { Item });
