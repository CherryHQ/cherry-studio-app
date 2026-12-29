import { useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { ContentStack, Inline } from '../../../layout/content-stack';
import { useMessageListDisclosureToggle } from '../../../layout/message-list-disclosure';
import { useLayoutWidth } from '../../../layout/use-layout-width';
import { Button } from '../../button';
import { Chip } from '../../chip';
import { Badge, type BadgeProps } from '../../chip/badge';
import { ValueRow } from '../../section/value-row';
import { Typography } from '../../typography';

type Cell = {
  text: string;
  numeric: boolean;
  /** Keep the underlying value separate from rounded or localized text. */
  sortValue?: number | string | null;
  badge?: { tone?: BadgeProps['tone'] };
};
type Row = { key: string; cells: readonly Cell[]; action?: ReactNode };
type Sort = { column: number; direction: 'ascending' | 'descending' };
type TableProps = {
  headers: readonly string[];
  rows: readonly Row[];
  sort?: { locale?: string; ascending: string; descending: string; reset: string };
  filter?: { column: number; label: string; allLabel: string };
};

function orderValue(cell: Cell) {
  return cell.sortValue === undefined ? cell.text : cell.sortValue;
}

function compareRows(a: Row, b: Row, sort: Sort, locale?: string) {
  const left = orderValue(a.cells[sort.column]);
  const right = orderValue(b.cells[sort.column]);
  // Missing readings stay last in both directions. Equal values retain source order.
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  const result =
    typeof left === 'number' && typeof right === 'number'
      ? left - right
      : typeof left === 'number'
        ? -1
        : typeof right === 'number'
          ? 1
          : left.localeCompare(right, locale);
  return sort.direction === 'ascending' ? result : -result;
}

// Estimate in ems for the first layout. Full-width glyphs, including CJK,
// need more room than Latin digits. Never truncate a value to keep a grid.
function textWidth(text: string) {
  return Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 1 : 0.62), 0);
}

export function Table({ headers, rows, sort, filter }: TableProps) {
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const { fontSize } = useResolveClassNames('text-sm');
  const preserve = useMessageListDisclosureToggle();
  const [order, setOrder] = useState<Sort>();
  const [selection, setSelection] = useState<string>();
  const options =
    filter && headers[filter.column] !== undefined
      ? [...new Set(rows.map(({ cells }) => cells[filter.column].text).filter(Boolean))]
      : [];
  const selected =
    options.length > 1 && selection && options.includes(selection) ? selection : undefined;
  const filtered =
    filter && selected ? rows.filter(({ cells }) => cells[filter.column].text === selected) : rows;
  const active = sort && order && headers[order.column] !== undefined ? order : undefined;
  const visible = active
    ? [...filtered].sort((a, b) => compareRows(a, b, active, sort?.locale))
    : filtered;
  const cellWidth = (width - (headers.length - 1) * 12) / headers.length;
  const em = (Number(fontSize) || 14) * Math.max(1, fontScale);
  const stack =
    width > 0 &&
    (cellWidth < em * 5.5 ||
      headers.some(
        (header, i) =>
          (textWidth(header) + (sort ? 3 : 0)) * em > cellWidth ||
          rows.some(
            ({ cells }) => (textWidth(cells[i].text) + (cells[i].badge ? 1.5 : 0)) * em > cellWidth,
          ),
      ));
  const keys = headers.map((header, index) => JSON.stringify([header, index]));
  const numeric = headers.map((_, i) => rows.some(({ cells }) => cells[i].numeric));
  return (
    <ContentStack gap="compact" onLayout={onLayout}>
      {filter && options.length > 1 ? (
        <Inline wrap gap="compact">
          <Typography.Caption>
            {filter.label} · {headers[filter.column]}
          </Typography.Caption>
          <Chip.Selectable
            selected={!selected}
            onSelectedChange={() => {
              preserve();
              setSelection(undefined);
            }}
          >
            {filter.allLabel}
          </Chip.Selectable>
          {options.map((option) => (
            <Chip.Selectable
              key={option}
              selected={selected === option}
              onSelectedChange={(checked) => {
                preserve();
                setSelection(checked ? option : undefined);
              }}
            >
              {option}
            </Chip.Selectable>
          ))}
        </Inline>
      ) : null}
      {sort ? (
        <Inline wrap={stack} gap={stack ? 'compact' : 'item'}>
          {headers.map((header, column) => {
            const direction = active?.column === column ? active.direction : undefined;
            const next = !direction
              ? 'ascending'
              : direction === 'ascending'
                ? 'descending'
                : 'reset';
            return (
              <ContentStack key={keys[column]} size={stack ? 'contained' : 'remaining'}>
                <Button
                  variant={direction ? 'secondary' : 'ghost'}
                  size="sm"
                  touchTarget="control"
                  accessibilityLabel={header}
                  accessibilityValue={direction ? { text: sort[direction] } : undefined}
                  accessibilityHint={sort[next]}
                  onPress={() => {
                    preserve();
                    setOrder(next === 'reset' ? undefined : { column, direction: next });
                  }}
                >
                  {header + (direction === 'ascending' ? ' ↑' : direction ? ' ↓' : ' ↕')}
                </Button>
              </ContentStack>
            );
          })}
        </Inline>
      ) : stack ? null : (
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
      {visible.map(({ key, cells, action }, rowIndex) => (
        <View key={key} className={rowIndex ? 'border-t border-border-subtle pt-2' : undefined}>
          {stack ? (
            <ContentStack gap="tight">
              {cells[0].badge ? (
                <Badge accessible label={cells[0].text} tone={cells[0].badge.tone} />
              ) : (
                <Typography.Body
                  emphasis="medium"
                  accessibilityLabel={headers[0] + ', ' + cells[0].text}
                >
                  {cells[0].text}
                </Typography.Body>
              )}
              {cells.slice(1).map(({ text, badge }, i) =>
                badge ? (
                  <Inline key={keys[i + 1]} wrap justify="between" gap="compact">
                    <Typography.Caption>{headers[i + 1]}</Typography.Caption>
                    <Badge accessible label={text} tone={badge.tone} />
                  </Inline>
                ) : (
                  <ValueRow
                    key={keys[i + 1]}
                    label={headers[i + 1]}
                    value={text}
                    variant="detail"
                  />
                ),
              )}
            </ContentStack>
          ) : (
            <Inline gap="item" align={cells.some((cell) => cell.badge) ? 'center' : 'baseline'}>
              {cells.map(({ text, badge }, i) =>
                badge ? (
                  <Inline
                    key={keys[i]}
                    size="remaining"
                    justify={numeric[i] ? 'end' : undefined}
                    accessible
                    accessibilityLabel={headers[i] + ', ' + text}
                  >
                    <Badge accessible label={text} tone={badge.tone} />
                  </Inline>
                ) : (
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
                ),
              )}
            </Inline>
          )}
          {action ? <View className="mt-1 max-w-full items-end">{action}</View> : null}
        </View>
      ))}
    </ContentStack>
  );
}
