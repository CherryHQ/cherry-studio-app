/**
 * A composite imports its children directly. Let those children use the same doubles as
 * the public entry point. A getter defers lookup until the suite's own factory has returned.
 */
export function forward(...names: string[]) {
  const children: Record<string, unknown> = {};
  for (const name of names) {
    Object.defineProperty(children, name, {
      enumerable: true,
      configurable: true,
      get: () => jest.requireMock<Record<string, unknown>>('@cherrystudio/ui/components')[name],
    });
  }
  return children;
}

/** Keep row actions lazy in host tests without mounting a native gesture or keyboard overlay. */
export function messageMenu() {
  const { createElement, useState } = jest.requireActual<typeof import('react')>('react');
  type Node = import('react').ReactNode;
  type Item = import('../src/components/message-row/message-menu').MessageMenuItem;
  function Trigger({ children, menu, testID }: { children: Node; menu: Node; testID: string }) {
    const [open, setOpen] = useState(false);
    return createElement(
      'MessageMenu',
      { testID, onLongPress: () => setOpen(true) },
      children,
      open ? menu : null,
    );
  }
  return Object.assign(Trigger, {
    Provider: ({ children }: { children: Node }) => children,
    Text: ({ children }: { children: (selectable: boolean, selecting: boolean) => Node }) =>
      children(true, false),
    Info: (props: object) => createElement('MessageMenuInfo', props),
    Panel: ({ header, items, ...props }: { header?: Node; items: Item[] }) =>
      createElement(
        'MessageMenuPanel',
        { ...props, items },
        header,
        ...items.map((item) => createElement('MessageMenuRow', { ...item, key: item.id })),
      ),
  });
}
