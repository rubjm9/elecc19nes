import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { NotifyContext } from './notify';
import type { Notify, NotifyKind } from './notify';

const TOAST_MS = 5000;

/** Aviso flotante único para toda la app: los errores de cualquier pantalla se ven aquí. */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; kind: NotifyKind } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback<Notify>((message, kind = 'error') => {
    setToast({ message, kind });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <NotifyContext.Provider value={notify}>
      {children}
      {toast && (
        <div className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[70] flex justify-center pointer-events-none">
          <div
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className={`toast-in pointer-events-auto max-w-md rounded-2xl px-5 py-3.5 text-sm font-semibold text-white shadow-[0_18px_40px_-14px_rgb(7_31_38/0.6)] ${
              toast.kind === 'error' ? 'bg-rose-600' : 'bg-cyan-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </NotifyContext.Provider>
  );
}
