import { Notification } from '@mantine/core';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import { useT } from '../i18n/index.ts';

export type ToastColor = 'red' | 'blue' | 'green';

export interface Toast {
  id: number;
  title: string;
  message: string;
  color: ToastColor;
}

export interface ToastInput {
  message: string;
  title?: string;
  color?: ToastColor;
}

export const MAX_TOASTS = 4;

export function addToast(toasts: readonly Toast[], toast: Toast, max = MAX_TOASTS): Toast[] {
  const next = [...toasts, toast];
  return next.slice(Math.max(0, next.length - Math.max(1, max)));
}

export function removeToast(toasts: readonly Toast[], id: number): Toast[] {
  return toasts.filter((toast) => toast.id !== id);
}

interface ToasterValue {
  showToast: (input: ToastInput) => void;
}

const ToasterContext = createContext<ToasterValue | undefined>(undefined);

export function Toaster({ children }: { children: ReactNode }) {
  const t = useT();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const showToast = useCallback((input: ToastInput) => {
    const id = nextId.current;
    nextId.current += 1;
    const toast: Toast = {
      id,
      title: input.title ?? '',
      message: input.message,
      color: input.color ?? 'blue',
    };
    setToasts((current) => addToast(current, toast));
  }, []);

  const closeToast = useCallback((id: number) => {
    setToasts((current) => removeToast(current, id));
  }, []);

  const value = useMemo<ToasterValue>(() => ({ showToast }), [showToast]);

  return (
    <ToasterContext.Provider value={value}>
      {children}
      <div
        style={{
          position: 'fixed',
          top: 'calc(56px + var(--mantine-spacing-md))',
          right: 'var(--mantine-spacing-md)',
          zIndex: 500,
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--mantine-spacing-sm)',
          width: 'min(24rem, calc(100vw - 2rem))',
          pointerEvents: 'none',
        }}
      >
        {toasts.map((toast) => (
          <Notification
            key={toast.id}
            color={toast.color}
            title={toast.title}
            onClose={() => closeToast(toast.id)}
            closeButtonProps={{ 'aria-label': t('toast.close') }}
            style={{ pointerEvents: 'auto' }}
          >
            {toast.message}
          </Notification>
        ))}
      </div>
    </ToasterContext.Provider>
  );
}

export function useToaster(): ToasterValue {
  const value = useContext(ToasterContext);
  if (value === undefined) throw new Error('useToaster must be used inside Toaster');
  return value;
}
