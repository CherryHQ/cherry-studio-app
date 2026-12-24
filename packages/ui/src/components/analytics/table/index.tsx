import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { ContentStack, Inline } from '../../../layout/content-stack';
import { useLayoutWidth } from '../../../layout/use-layout-width';
import { ValueRow } from '../../section/value-row';
import { Typography } from '../../typography';

type Cell = { text: string; numeric: boolean };
type TableProps = {
  headers: readonly string[];
  rows: readonly { key: string; cells: readonly Cell[] }[];
};

// Estimate in ems for the first layout. Full-width glyphs, including CJK,
// need more room than Latin digits. Never truncate a value to keep a grid.
function textWidth(text: string) {
  return Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 1 : 0.62), 0);
}

export function Table({ headers, rows }: TableProps) {
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const { fontSize } = useResolveClassNames('text-sm');
  const cellWidth = (width - (headers.length - 1) * 12) / headers.length;
  const em = (Number(fontSize) || 14) * Math.max(1, fontScale);
  const stack =
    width > 0 &&
    (cellWidth < em * 5.5 ||
      headers.some(
        (header, i) =>
          textWidth(header) * em > cellWidth ||
          rows.some(({ cells }) => textWidth(cells[i].text) * em > cellWidth),
      ));
  const keys = headers.map((header, index) => JSON.stringify([header, index]));
  const numeric = headers.map((_, i) => rows.some(({ cells }) => cells[i].numeric));
  return (
    <ContentStack gap="compact" onLayout={onLayout}>
      {stack ? null : (
        <Inline align="start" gap="item">
          {headers.map((header, index) => (
            <Typography.Caption
              key={keys[index]}
              fit="remaining"
              align={numeric[index] ? 'right' : undefined}
              emphasis="medium"
            >
              {header}
            </Typography.Caption>
          ))}
        </Inline>
      )}
      {rows.map(({ key, cells }, rowIndex) => (
        <View key={key} className={rowIndex ? 'border-t border-border-subtle pt-2' : undefined}>
          {stack ? (
            <ContentStack gap="tight">
              <Typography.Body
                emphasis="medium"
                accessibilityLabel={headers[0] + ', ' + cells[0].text}
              >
                {cells[0].text}
              </Typography.Body>
              {cells.slice(1).map(({ text }, i) => (
                <ValueRow key={keys[i + 1]} label={headers[i + 1]} value={text} variant="detail" />
              ))}
            </ContentStack>
          ) : (
            <Inline gap="item" align="baseline">
              {cells.map(({ text }, i) => (
                <Typography.Compact
                  key={keys[i]}
                  fit="remaining"
                  align={numeric[i] ? 'right' : undefined}
                  format={numeric[i] ? 'numeric' : undefined}
                  emphasis={i === 0 ? 'medium' : undefined}
                  accessibilityLabel={headers[i] + ', ' + text}
                >
                  {text}
                </Typography.Compact>
              ))}
            </Inline>
          )}
        </View>
      ))}
    </ContentStack>
  );
}
