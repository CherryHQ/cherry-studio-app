import { Accordion } from '@ui/components/accordion';
import { ContentList } from '@ui/components/content-list';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { PageControls } from '@ui/components/page-controls';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { useMessageListDisclosureToggle } from '@ui/layout/message-list-disclosure';
import { prepareMathMarkdown } from '@ui/markdown/prepare-math-markdown';
import type { PropsWithChildren, ReactNode } from 'react';

export function Group({ children }: PropsWithChildren) {
  return <ContentStack gap="group">{children}</ContentStack>;
}

export function Stack({ children }: PropsWithChildren) {
  return <ContentStack gap="item">{children}</ContentStack>;
}

export function Row({
  children,
  flow,
}: PropsWithChildren<{
  flow?: {
    gap?: 'compact' | 'item';
    align?: 'start' | 'center' | 'end' | 'baseline';
    justify?: 'start' | 'center' | 'end' | 'between';
  };
}>) {
  return (
    <Inline
      wrap
      gap={flow?.gap ?? 'item'}
      align={flow?.align ?? 'start'}
      justify={flow?.justify === 'start' ? undefined : flow?.justify}
    >
      {children}
    </Inline>
  );
}

export function Steps({ items }: { items: readonly string[] }) {
  return <ContentList marker="number">{items}</ContentList>;
}

export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  const preserve = useMessageListDisclosureToggle();
  const triggerTitle =
    prepareMathMarkdown(title) !== null ? (
      <CardMathText fallback={title} interactive={false} role="descriptionMedium" text={title} />
    ) : (
      title
    );
  return (
    <Accordion type="single" variant="inline" onValueChange={preserve}>
      <Accordion.Item value="details">
        <Accordion.Trigger>{triggerTitle}</Accordion.Trigger>
        <Accordion.Content>
          <ContentStack gap="compact">
            {typeof children === 'string' ? (
              <CardMathText
                fallback={<Typography.Body>{children}</Typography.Body>}
                role="body"
                text={children}
              />
            ) : (
              children
            )}
          </ContentStack>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion>
  );
}

export function Pages({
  label,
  titles,
  index,
  previousLabel,
  nextLabel,
  onChange,
  children,
}: PropsWithChildren<{
  label: string;
  titles: readonly string[];
  index: number;
  previousLabel: string;
  nextLabel: string;
  onChange: (index: number) => void;
}>) {
  const preserve = useMessageListDisclosureToggle();
  const go = (i: number) => {
    preserve();
    onChange(i);
  };
  return (
    <ContentStack gap="compact">
      <Inline justify="between" wrap gap="compact">
        <Typography.Body emphasis="strong" accessibilityRole="header" fit="compress">
          {titles[index]}
        </Typography.Body>
        {titles.length > 1 ? (
          <PageControls
            pageLabel={label + ', ' + titles[index]}
            countLabel={String(index + 1) + ' / ' + titles.length}
            previousLabel={previousLabel}
            nextLabel={nextLabel}
            onPrevious={index > 0 ? () => go(index - 1) : undefined}
            onNext={index + 1 < titles.length ? () => go(index + 1) : undefined}
          />
        ) : null}
      </Inline>
      <ContentStack key={titles[index]} gap="compact">
        {children}
      </ContentStack>
    </ContentStack>
  );
}
