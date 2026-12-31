import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import { Accordion } from '@ui/components/accordion';
import { Button } from '@ui/components/button';
import { AttachmentImage } from '@ui/components/image-viewport/attachment-image';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { useMessageListDisclosureToggle } from '@ui/layout/message-list-disclosure';

const noLinks: readonly (readonly [string, string])[] = [];

export function Diagram({
  label,
  keys,
  details,
  links = noLinks,
  value,
  onValueChange,
  outgoingLabel,
  incomingLabel,
}: {
  label: string;
  keys: readonly string[];
  details: readonly string[];
  links?: readonly (readonly [string, string])[];
  value: string;
  onValueChange: (key: string) => void;
  outgoingLabel: string;
  incomingLabel: string;
}) {
  const preserve = useMessageListDisclosureToggle();
  const select = (key: string | null) => {
    if (key && key !== value) {
      preserve();
      onValueChange(key);
    }
  };
  // Resolve a single hop, even for a cycle. An unknown endpoint cannot
  // create a target. The original steps remain readable independently.
  function neighbors(key: string, direction: 'outgoing' | 'incoming') {
    const outgoing = direction === 'outgoing';
    const destinations = keys.filter(
      (other) =>
        other !== key &&
        links.some(([a, b]) => (outgoing ? a === key && b === other : b === key && a === other)),
    );
    if (!destinations.length) return null;
    const title = outgoing ? outgoingLabel : incomingLabel;
    return (
      <Inline wrap gap="compact">
        <Typography.Caption>{title}</Typography.Caption>
        {destinations.map((item) => (
          <Button
            key={item}
            size="sm"
            variant="secondary"
            accessibilityLabel={[title, item].join(', ')}
            onPress={() => select(item)}
          >
            {item}
          </Button>
        ))}
      </Inline>
    );
  }
  return (
    <ContentStack gap="tight">
      <Typography.Body accessibilityRole="header" emphasis="strong">
        {label}
      </Typography.Body>
      <Accordion
        type="single"
        variant="inline"
        value={value}
        collapsible={false}
        onValueChange={select}
      >
        {keys.map((key, i) => (
          <Accordion.Item
            key={key}
            value={key}
            step={{
              number: i + 1,
              connected:
                i + 1 < keys.length &&
                (!links.length || links.some(([a, b]) => a === key && b === keys[i + 1])),
            }}
          >
            <Accordion.Trigger>
              <Typography.Body emphasis={key === value ? 'strong' : 'medium'}>
                {key}
              </Typography.Body>
            </Accordion.Trigger>
            <Accordion.Content>
              <ContentStack gap="compact">
                <Typography.Body>{details[i]}</Typography.Body>
                {neighbors(key, 'incoming')}
                {neighbors(key, 'outgoing')}
              </ContentStack>
            </Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion>
    </ContentStack>
  );
}

export function Photo({
  caption,
  uri,
  failureLabel,
  annotations,
  onOpen,
}: {
  caption: string;
  uri: string;
  failureLabel: string;
  annotations: readonly { id: number; x: number; y: number; text: string }[];
  onOpen: () => void;
}) {
  return (
    <ContentStack gap="compact">
      <AttachmentImage
        key={uri}
        label={caption}
        failureLabel={failureLabel}
        uri={uri}
        inspection={{
          annotations,
          onOpen,
        }}
      />
      <Typography.Description>{caption}</Typography.Description>
      {annotations.map(({ id, text }) => (
        <Typography.Caption key={id}>
          {id}. {text}
        </Typography.Caption>
      ))}
    </ContentStack>
  );
}

export function Source({
  note,
  title,
  onOpen,
}: {
  note: string;
  title?: string;
  onOpen?: () => void;
}) {
  return (
    <ContentStack gap="tight">
      <Typography.Description>{note}</Typography.Description>
      {onOpen && title ? (
        <TactilePressable accessibilityRole="link" accessibilityLabel={title} onPress={onOpen}>
          <Inline gap="snug">
            <Typography.Body emphasis="medium" fit="compress">
              {title}
            </Typography.Body>
            <Glyph icon={ExternalLinkIcon} size="message" tone="muted" />
          </Inline>
        </TactilePressable>
      ) : title ? (
        <Typography.Caption>{title}</Typography.Caption>
      ) : null}
    </ContentStack>
  );
}
