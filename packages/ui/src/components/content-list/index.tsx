import { Children, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { useMessageListDisclosureToggle } from '../../layout/message-list-disclosure';
import { Button } from '../button';
import { Typography } from '../typography';

export type ContentListProps = {
  children: ReactNode;
  marker?: 'none' | 'bullet' | 'number';
  preview?: { count: number; expandLabel: string; collapseLabel: string };
};

/** Short, in-flow lists share the surrounding reader's scroll and text size. */
function ContentListRoot({ children, marker = 'none', preview }: ContentListProps) {
  const [expanded, setExpanded] = useState(false);
  const preserve = useMessageListDisclosureToggle();
  const items = Children.toArray(children);
  const fold =
    preview && Number.isInteger(preview.count) && preview.count > 0 && preview.count < items.length
      ? preview
      : undefined;
  if (!items.length) return null;
  return (
    <ContentStack gap="compact">
      <ContentStack role="list" gap={marker === 'none' ? 'item' : 'compact'}>
        {Children.map(fold && !expanded ? items.slice(0, fold.count) : items, (item, index) => (
          <Inline role="listitem" align={marker === 'none' ? 'start' : 'baseline'} gap="compact">
            {marker !== 'none' ? (
              <Typography.Caption format="numeric" accessible={marker === 'number'}>
                {marker === 'number' ? String(index + 1) + '.' : '•'}
              </Typography.Caption>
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
      {fold ? (
        <Button
          variant="ghost"
          size="sm"
          touchTarget="control"
          accessibilityState={{ expanded }}
          onPress={() => {
            preserve();
            setExpanded((current) => !current);
          }}
        >
          {expanded ? fold.collapseLabel : fold.expandLabel}
        </Button>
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
  return (
    <Inline align="start" gap="compact">
      {leading}
      <Inline wrap size="remaining" align="start" justify="between" gap="compact">
        <View className="max-w-full grow basis-36 gap-0.5">
          <Typography.Body emphasis="medium">{title}</Typography.Body>
          {description ? <Typography.Description>{description}</Typography.Description> : null}
        </View>
        {value || children ? (
          <ContentStack size="contained" align="end" gap="tight">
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
