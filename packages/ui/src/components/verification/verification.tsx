import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { Scanner } from './scanner';

function Code({
  value,
  label,
  instruction,
}: {
  value: string;
  label: string;
  instruction?: string;
}) {
  return (
    <View
      className={
        instruction ? 'gap-4 rounded-2xl bg-card p-6' : 'items-center gap-2 rounded-2xl bg-card p-6'
      }
    >
      {instruction ? (
        <Typography.Body>{instruction}</Typography.Body>
      ) : (
        <Typography.Description>{label}</Typography.Description>
      )}
      <Text
        selectable
        accessibilityLabel={`${label}: ${value.split('').join(' ')}`}
        className="font-mono text-3xl text-foreground"
      >
        {value}
      </Text>
    </View>
  );
}

type Step = {
  id: string;
  label: string;
  status: 'current' | 'failed' | 'done';
  description?: string;
};

function Steps({ steps, title }: { steps: readonly Step[]; title?: string }) {
  return (
    <ContentStack gap={title ? 'group' : 'panel'}>
      {title ? (
        <Typography.Description accessibilityRole="header" emphasis="medium">
          {title}
        </Typography.Description>
      ) : null}
      {steps.map(({ id, status, label, description }, index) => (
        <Inline
          align={description ? 'start' : 'center'}
          gap={description ? 'item' : 'group'}
          key={id}
        >
          {status === 'done' ? (
            <Glyph
              accessible={description ? false : undefined}
              icon={CheckIcon}
              size="control"
              fixed={Boolean(description)}
            />
          ) : status === 'failed' ? (
            <Glyph
              accessible={false}
              icon={CircleAlertIcon}
              size="control"
              tone="destructive"
              fixed
            />
          ) : (
            <Text
              accessible={description ? false : undefined}
              className={
                description
                  ? 'w-5 shrink-0 text-center text-sm text-muted-foreground'
                  : 'w-5 text-center text-sm text-muted-foreground'
              }
            >
              {index + 1}
            </Text>
          )}
          {description ? (
            <ContentStack gap="tight" size="remaining">
              <Typography.Body>{label}</Typography.Body>
              <Typography.Description>{description}</Typography.Description>
            </ContentStack>
          ) : (
            <Typography.Body fit="fill">{label}</Typography.Body>
          )}
        </Inline>
      ))}
    </ContentStack>
  );
}

export const Verification = { Scanner, Code, Steps } as const;
