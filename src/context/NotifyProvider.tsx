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
        <div className="fixed inset-x-4 bottom-4 z-[60] flex justify-center pointer-events-none">
          <div
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto max-w-md rounded-lg px-4 py-3 text-sm font-medium shadow-lg text-white ${
              toast.kind === 'error' ? 'bg-red-600' : 'bg-slate-700'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </NotifyContext.Provider>
  );
}
