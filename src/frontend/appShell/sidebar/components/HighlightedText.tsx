import { useMemo } from 'react';
import { Text, type TextProps } from 'react-native';

import {
  getSearchHighlightSegments,
  type SearchHighlightMode,
} from '@/frontend/utils/searchHighlight';

type HighlightedTextProps = Pick<TextProps, 'className' | 'numberOfLines'> & {
  mode?: SearchHighlightMode;
  query?: string;
  text: string;
};

export function HighlightedText({ mode, query, text, ...props }: HighlightedTextProps) {
  const segments = useMemo(
    () => (query ? getSearchHighlightSegments(text, query, mode) : undefined),
    [mode, query, text],
  );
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
