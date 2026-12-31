import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  findNodeHandle,
  Platform,
  TextInput,
  type TurboModule,
  TurboModuleRegistry,
  View,
  type ViewInstance,
} from 'react-native';

import type { MenuAnchor } from '../../menu/menu.types';

export type TextRect = { left: number; top: number; width: number; height: number };
export type MessageTextMatch = { text: string; start: number; length: number };

interface NativeMessageSelection extends TurboModule {
  /** Resolves when the system selection ends, including dismissal without an action. */
  select(tags: number[], x: number, y: number): Promise<void>;
  dismiss(tag: number): void;
  locate?(tag: number, passage: string, start: number, length: number): Promise<TextRect[] | null>;
}

export async function locateMessageText(row: ViewInstance | null, match: MessageTextMatch) {
  if (!row) return;
  const native = TurboModuleRegistry.get<NativeMessageSelection>('CherryMessageSelection');
  if (!native?.locate) return;
  const tag = findNodeHandle(row);
  if (typeof tag !== 'number') return;
  return native.locate(tag, match.text, match.start, match.length);
}

type SelectionContext = {
  active: boolean;
  register: (view: ViewInstance | null) => void | (() => void);
};

export const MessageSelectionContext = createContext<SelectionContext | null>(null);

/** The row owns the handoff. Never move message text or selection actions into a second reader. */
export function useMessageSelection() {
  const roots = useRef<Set<ViewInstance> | null>(null);
  const [point, start] = useState<MenuAnchor | null>(null);
  const active = !!point;
  const register = useCallback((view: ViewInstance | null) => {
    if (!view) return;
    const views = (roots.current ??= new Set());
    views.add(view);
    return () => {
      views.delete(view);
    };
  }, []);
  const context = useMemo(() => ({ active, register }), [active, register]);

  useEffect(() => {
    if (!point) return;
    const native = TurboModuleRegistry.get<NativeMessageSelection>('CherryMessageSelection');
    let cancelled = false;
    let owner: number | undefined;
    const finish = () => {
      if (!cancelled) start(null);
    };
    // The native text views need the committed selectable prop before they can take focus.
    const frame = requestAnimationFrame(() => {
      const tags = Array.from(roots.current ?? [], (view) => findNodeHandle(view)).filter(
        (tag) => typeof tag === 'number',
      );
      if (!native || tags.length === 0) {
        finish();
        return;
      }
      owner = tags[0];
      void native.select(tags, point.pageX, point.pageY).then(finish, finish);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (owner !== undefined) native?.dismiss(owner);
    };
  }, [point]);

  return { active, context, start };
}

/** Mark only body text, never tool cards, captions or buttons in the same message. */
export function MessageText({
  plainText,
  children,
}: {
  plainText?: string | (() => string);
  children: (selectable: boolean, selecting: boolean) => ReactNode;
}) {
  const selection = use(MessageSelectionContext);
  if (!selection) return children(true, false);

  // On iOS a selectable RN paragraph only offers Copy All. Keep its measured box and
  // put a read-only system text view over it for the lifetime of the selection.
  const showPlainView = Platform.OS === 'ios' && selection.active && plainText !== undefined;
  return (
    <View collapsable={!selection.active} ref={selection.active ? selection.register : undefined}>
      {showPlainView ? (
        <>
          <View accessibilityElementsHidden className="opacity-0">
            {children(false, false)}
          </View>
          <TextInput
            className="absolute inset-0 m-0 p-0 text-base text-foreground"
            multiline
            readOnly
            scrollEnabled={false}
            value={typeof plainText === 'function' ? plainText() : plainText}
          />
        </>
      ) : (
        children(selection.active, selection.active)
      )}
    </View>
  );
}
