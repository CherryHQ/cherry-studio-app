import { computed, Image, Text } from 'nsh';
import { TextView } from 'nsh/base';

import type { TranscriptAppearance } from '../protocol';

// Model-authored URLs never grant network or filesystem access. Managed files
// are supplied separately through the host's existing preview service.
export function Prose(props: {
  text: string;
  theme: TranscriptAppearance;
  pending?: boolean;
  testID?: string;
}) {
  const theme = () => props.theme;
  // TextView can keep completed Markdown blocks while only the source text grows.
  const streaming = computed(() => !!props.pending);
  const inlineImage = (image: { src: string; alt?: string }) =>
    /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(image.src) ? (
      <Image
        src={image.src}
        testID="nsh-inline-image"
        accessibilityLabel={image.alt}
        style={{ width: '100%', maxHeight: 320, objectFit: 'contain' }}
      />
    ) : (
      <Text style={{ fontSize: theme().captionSize, color: theme().muted }}>{image.alt ?? ''}</Text>
    );
  return (
    <TextView
      testID={props.testID}
      markdown={props.text}
      options={{ streaming: streaming(), images: true, preserveLineBreaks: true }}
      renderImage={inlineImage}
      links="report"
      selectable
      classes={{
        heading: 'font-semibold',
        strong: 'font-semibold',
        code: 'font-mono',
        codeBlockCode: 'font-mono',
        codeBlock: 'rounded-xl',
        table: 'rounded-xl',
        tableHeaderCell: 'font-semibold',
      }}
      styles={{
        root: {
          fontSize: theme().fontSize,
          lineHeight: theme().lineHeight + 2,
          color: theme().foreground,
          gap: 12,
        },
        heading: { fontSize: theme().fontSize, lineHeight: theme().lineHeight },
        heading1: theme().heading[0],
        heading2: theme().heading[1],
        heading6: { fontSize: theme().compactSize, lineHeight: theme().compactHeight },
        link: { color: theme().link },
        list: { gap: 6, paddingLeft: 12 },
        listMarker: { color: theme().foreground, fontSize: theme().fontSize },
        blockquote: {
          borderLeftColor: theme().border,
          borderLeftWidth: 3,
          paddingLeft: 12,
          color: theme().muted,
        },
        code: {
          fontSize: theme().compactSize,
          backgroundColor: theme().inlineCode,
          color: theme().inlineInk,
        },
        codeBlock: { backgroundColor: theme().codeBlock, padding: 12 },
        codeBlockCode: {
          color: theme().foreground,
          fontSize: theme().compactSize,
          lineHeight: theme().compactHeight,
        },
        table: { borderColor: theme().border, borderWidth: 1 },
        tableHead: { backgroundColor: theme().secondary },
        tableHeaderCell: { color: theme().foreground },
        tableCell: {
          fontSize: theme().compactSize,
          lineHeight: theme().compactHeight,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderColor: theme().border,
        },
      }}
    />
  );
}
