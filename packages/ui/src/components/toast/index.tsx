import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Portal } from '../portal';
import { ToastItem } from './components/toast-item';
import type {
  ActiveToast,
  ToastController,
  ToastProviderProps,
  ToastShowOptions,
} from './toast.types';

const DEFAULT_TOAST_DURATION = 4000;
const ToastContext = createContext<ToastController | null>(null);

function ToastProvider({ children }: ToastProviderProps) {
  const [activeToasts, setActiveToasts] = useState<ActiveToast[]>([]);
  const nextIdRef = useRef(0);
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const hide = useCallback(
    (id: string) => {
      clearTimer(id);
      setActiveToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const show = useCallback(
    ({ duration: toastDuration = DEFAULT_TOAST_DURATION, ...options }: ToastShowOptions) => {
      nextIdRef.current += 1;
      const id = `toast-${nextIdRef.current}`;

      setActiveToasts((prev) => {
        for (const existing of prev) {
          clearTimer(existing.id);
        }
        return [{ id, options }];
      });

      if (toastDuration > 0 && Number.isFinite(toastDuration)) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setActiveToasts((prev) => prev.filter((item) => item.id !== id));
        }, toastDuration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [clearTimer],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const controller = useMemo<ToastController>(() => ({ show, hide }), [hide, show]);

  return (
    <ToastContext value={controller}>
      {children}
      {activeToasts.length > 0 ? (
        <Portal name="cherry-toast">
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {activeToasts.map((item) => (
              <ToastItem activeToast={item} key={item.id} onHide={hide} />
            ))}
          </View>
        </Portal>
      ) : null}
    </ToastContext>
  );
}

export function useToast() {
  const toast = use(ToastContext);

  if (!toast) {
    throw new Error('useToast must be used within Toast.Provider');
  }

  return { toast };
}

export const Toast = {
  Provider: ToastProvider,
};

export type {
  ToastController,
  ToastProviderProps,
  ToastShowOptions,
  ToastVariant,
} from './toast.types';
