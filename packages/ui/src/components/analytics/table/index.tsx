import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import { Accordion } from '@ui/components/accordion';
import { Chip } from '@ui/components/chip';
import { Badge, type BadgeProps } from '@ui/components/chip/badge';
import { ValueRow } from '@ui/components/section/value-row';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { useMessageListDisclosureToggle } from '@ui/layout/message-list-disclosure';
import { useLayoutWidth } from '@ui/layout/use-layout-width';
import { useState, type ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { TableActionContext } from './action-context';

type Reading = { amount: number | null; unit?: string; currency?: string; period?: string };
type Cell = {
  text: string;
  /** Keep the underlying value separate from rounded or localized text. */
  sortValue?: number | string | null | Reading;
  badge?: { tone?: BadgeProps['tone'] };
};
type Row = { key: string; cells: readonly Cell[]; action?: ReactNode };
type Sort = { column: number; direction: 'ascending' | 'descending' };
type Column = {
  key: string;
  header: string;
  label: string;
  numeric: boolean;
  minWidth: number;
  direction?: Sort['direction'];
};
type TableProps = {
  headers: readonly string[];
  rows: readonly Row[];
  sort?: {
    label: string;
    withFilterLabel: string;
    locale?: string;
    ascending: string;
    descending: string;
    reset: string;
  };
  filter?: { column: number; label: string; allLabel: string };
};

const minColumnGap = 12;

function orderValue({ sortValue, text }: Cell) {
  if (sortValue === undefined) return text;
  return sortValue !== null && typeof sortValue === 'object' ? sortValue.amount : sortValue;
}

// Inspect the entire column, including filtered-out records. Missing readings
// have no magnitude to compare and precision only affects the displayed text.
function canSort(rows: readonly Row[], column: number) {
  const kinds = new Set<string>();
  for (const { cells } of rows) {
    const cell = cells[column];
    const value = orderValue(cell);
    if (value === null) continue;
    if (typeof value === 'string') {
      kinds.add('text');
    } else {
      const reading = typeof cell.sortValue === 'object' ? cell.sortValue : undefined;
      kinds.add(
        JSON.stringify([
          reading?.currency,
          reading?.unit?.trim() || undefined,
          reading?.period?.trim() || undefined,
        ]),
      );
    }
  }
  return kinds.size === 1;
}

function compareRows(a: Row, b: Row, sort: Sort, locale?: string) {
  const left = orderValue(a.cells[sort.column]);
  const right = orderValue(b.cells[sort.column]);
  // Missing readings stay last in both directions. Equal values retain source order.
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  const result =
    typeof left === 'number' && typeof right === 'number'
      ? left - right
      : String(left).localeCompare(String(right), locale);
  return sort.direction === 'ascending' ? result : -result;
}

// Estimate in ems for the first layout. Full-width glyphs, including CJK,
// need more room than Latin digits. Never truncate a value to keep a grid.
function textWidth(text: string) {
  return Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 1 : 0.62), 0);
}

export function Table({ headers, rows, sort: requestedSort, filter }: TableProps) {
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
  const sortable = requestedSort ? headers.map((_, i) => canSort(rows, i)) : [];
  const sort = sortable.some(Boolean) ? requestedSort : undefined;
  const active = order && sortable[order.column] ? order : undefined;
  // A live edit may invalidate the current order. Do not silently restore it later.
  if (order && !active) setOrder(undefined);
  const visible = active
    ? [...filtered].sort((a, b) => compareRows(a, b, active, sort?.locale))
    : filtered;
  const em = (Number(fontSize) || 14) * Math.max(1, fontScale);
  // Reserve space for the sort indicator and all original values, even while filtering.
  const columns: Column[] = headers.map((header, index) => {
    const direction = active?.column === index ? active.direction : undefined;
    const units = Math.max(
      2.5,
      textWidth(header) + (sortable[index] ? 1.25 : 0),
      ...rows.map(({ cells }) => textWidth(cells[index].text)),
    );
    return {
      key: JSON.stringify([header, index]),
      header,
      direction,
      label: header + (direction === 'ascending' ? ' ↑' : direction ? ' ↓' : ''),
      numeric: rows.every(({ cells }) => typeof orderValue(cells[index]) !== 'string'),
      minWidth: Math.ceil(units * em),
    };
  });
  // A short label and its icon share any extra space with the data columns.
  const actionWidth = rows.some(({ action }) => action) ? Math.ceil(em * 7) : 0;
  const count = columns.length + (actionWidth ? 1 : 0);
  const contentWidth = columns.reduce((sum, column) => sum + column.minWidth, actionWidth);
  const requiredWidth = contentWidth + (count - 1) * minColumnGap;
  const stack = width > 0 && requiredWidth > width;
  // Share surplus width with the gutters so a right-aligned value and the next label stay distinct.
  const grid = {
    columns,
    actionWidth,
    columnGap: minColumnGap + Math.max(0, width - requiredWidth) / (count + 1),
  };
  const category = options.length > 1 ? filter : undefined;
  const controls = category && sort ? sort.withFilterLabel : (sort?.label ?? category?.label);
  const summary = [stack && active && columns[active.column].label, selected]
    .filter(Boolean)
    .join(' · ');

  return (
    <ContentStack onLayout={onLayout}>
      {controls ? (
        <Accordion type="single" variant="inline" onValueChange={preserve}>
          <Accordion.Item value="controls">
            <Accordion.Trigger>
              <Inline gap="compact">
                <SlidersHorizontalIcon
                  className="size-4 text-muted-foreground"
                  accessible={false}
                />
                <Typography.Description fit="remaining" emphasis="medium">
                  {controls}
                </Typography.Description>
                {summary ? <Typography.Caption fit="compress">{summary}</Typography.Caption> : null}
              </Inline>
            </Accordion.Trigger>
            <Accordion.Content>
              <View className="gap-3 pb-2">
                {sort ? (
                  <Inline wrap gap="compact">
                    <Typography.Caption>{sort.label}</Typography.Caption>
                    {columns.map(({ key, header, label, direction }, column) => {
                      if (!sortable[column]) return null;
                      const next = !direction
                        ? 'ascending'
                        : direction === 'ascending'
                          ? 'descending'
                          : 'reset';
                      return (
                        <Chip.Selectable
                          key={key}
                          accessibilityRole="button"
                          accessibilityLabel={header}
                          accessibilityValue={direction ? { text: sort[direction] } : undefined}
                          accessibilityHint={sort[next]}
                          selected={!!direction}
                          onSelectedChange={() => {
                            preserve();
                            setOrder(next === 'reset' ? undefined : { column, direction: next });
                          }}
                        >
                          {label}
                        </Chip.Selectable>
                      );
                    })}
                  </Inline>
                ) : null}
                {category ? (
                  <Inline wrap gap="compact">
                    <Typography.Caption>{headers[category.column]}</Typography.Caption>
                    <Chip.Selectable
                      selected={!selected}
                      onSelectedChange={() => {
                        preserve();
                        setSelection(undefined);
                      }}
                    >
                      {category.allLabel}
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
              </View>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>
      ) : null}
      {stack ? (
        visible.map((row, index) => (
          <View
            key={row.key}
            className={index ? 'mt-3 border-t border-border-subtle pt-3' : undefined}
          >
            <RecordDetails columns={columns} row={row} />
          </View>
        ))
      ) : (
        <>
          <GridRow {...grid} />
          {visible.map((row) => (
            <GridRow key={row.key} {...grid} row={row} />
          ))}
        </>
      )}
    </ContentStack>
  );
}

function GridRow({
  columns,
  actionWidth,
  columnGap,
  row,
}: {
  columns: readonly Column[];
  actionWidth: number;
  columnGap: number;
  row?: Row;
}) {
  return (
    <View
      className={
        row
          ? 'min-h-11 flex-row items-center border-t border-border-subtle py-1.5'
          : 'flex-row items-center py-2'
      }
      style={{ columnGap }}
    >
      {columns.map(({ key, header, label, numeric, minWidth }, i) => {
        const cell = row?.cells[i];
        return (
          <View key={key} className="grow shrink" style={{ flexBasis: minWidth }}>
            {!cell ? (
              <Typography.Caption align={numeric ? 'right' : undefined} emphasis="medium">
                {label}
              </Typography.Caption>
            ) : cell.badge ? (
              <Inline
                justify={numeric ? 'end' : undefined}
                accessible
                accessibilityLabel={header + ', ' + cell.text}
              >
                <Badge.Inline label={cell.text} tone={cell.badge.tone} />
              </Inline>
            ) : (
              <Typography.Compact
                align={numeric ? 'right' : undefined}
                format={numeric ? 'numeric' : undefined}
                emphasis={i === 0 ? 'medium' : undefined}
                accessibilityLabel={header + ', ' + cell.text}
              >
                {cell.text}
              </Typography.Compact>
            )}
          </View>
        );
      })}
      {actionWidth ? (
        <View className="grow shrink items-end" style={{ flexBasis: actionWidth }}>
          <TableActionContext value={true}>{row?.action}</TableActionContext>
        </View>
      ) : null}
    </View>
  );
}

function RecordDetails({
  columns,
  row: { cells, action },
}: {
  columns: readonly Column[];
  row: Row;
}) {
  const first = cells[0];
  return (
    <ContentStack gap="snug">
      <Inline wrap justify="between" gap="tight">
        {first.badge ? (
          <Badge.Inline label={first.text} tone={first.badge.tone} />
        ) : (
          <Typography.Body
            emphasis="medium"
            accessibilityLabel={columns[0].header + ', ' + first.text}
          >
            {first.text}
          </Typography.Body>
        )}
        {action ? <TableActionContext value={true}>{action}</TableActionContext> : null}
      </Inline>
      {cells.slice(1).map(({ text, badge }, i) =>
        badge ? (
          <Inline key={columns[i + 1].key} wrap justify="between" gap="compact">
            <Typography.Caption>{columns[i + 1].header}</Typography.Caption>
            <Badge.Inline label={text} tone={badge.tone} />
          </Inline>
        ) : (
          <ValueRow
            key={columns[i + 1].key}
            label={columns[i + 1].header}
            value={text}
            variant="detail"
          />
        ),
      )}
    </ContentStack>
  );
}
