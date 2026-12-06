import { createContext, useContext } from 'react';

export type NotifyKind = 'error' | 'info';
export type Notify = (message: string, kind?: NotifyKind) => void;

export const NotifyContext = createContext<Notify>(() => undefined);

/** Muestra un aviso global (toast). Sustituye a los `alert` y a los errores que antes no se veían. */
export const useNotify = (): Notify => useContext(NotifyContext);
