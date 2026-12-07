import { Text, type TextProps } from 'react-native';

import { getSearchHighlightSegments } from '@/frontend/utils/searchHighlight';

type HighlightedTextProps = Pick<TextProps, 'className' | 'numberOfLines'> & {
  query?: string;
  text: string;
};

export function HighlightedText({ query, text, ...props }: HighlightedTextProps) {
  const segments = query ? getSearchHighlightSegments(text, query) : undefined;
  let offset = 0;
  const content = segments?.map((segment) => {
    const start = offset;
    offset += segment.text.length;
    return segment.highlighted ? (
      <Text className="font-semibold text-primary" key={start}>
        {segment.text}
      </Text>
    ) : (
      segment.text
    );
  });

  return <Text {...props}>{content ?? text}</Text>;
}
