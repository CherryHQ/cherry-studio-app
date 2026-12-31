import { Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

import type { ApplicationRow } from '@/frontend/utils/applicationToolPresentation';

export function ApplicationToolDetails({
  rows,
  note,
}: {
  rows: readonly ApplicationRow[];
  note?: string;
}) {
  return (
    <ContentStack gap="control">
      {rows.map(({ key, label, value }) => (
        <Inline key={key ?? JSON.stringify([label, value])} gap="compact" justify="between" wrap>
          {label ? <Typography.Caption>{label}</Typography.Caption> : null}
          {value ? (
            <Typography.Body fit="compress" selectable>
              {value}
            </Typography.Body>
          ) : null}
        </Inline>
      ))}
      {note ? <Typography.Description>{note}</Typography.Description> : null}
    </ContentStack>
  );
}
