import { createContext, useContext } from 'react';
import type { FirestoreSession } from '../firebase/firestoreService';
import type { SessionView } from '../utils/electionAuthority';
import type { Election, Member, VotesMap } from '../types';

export interface SessionData {
  sessionId: string;
  mode: 'admin' | 'voter';
  session: FirestoreSession | null;
  /** Solo administradores: los votantes no pueden leer el censo. */
  members: Member[];
  /** Elecciones normalizadas a ids de miembro. */
  elections: { [id: string]: Election };
  /** Elecciones en el orden de la sesión. */
  electionsList: Election[];
  /** Admin: todos los votos (normalizados). Votante: solo los propios, bajo su clave. */
  votes: VotesMap;
  /** Vista de sesión para las funciones compartidas con el servidor (recuento, exclusiones). */
  view: SessionView;
  /** Ya llegó el primer snapshot de todo lo que necesita esta pantalla. */
  ready: boolean;
  error: string | null;
}

export const SessionDataContext = createContext<SessionData | null>(null);

export function useSessionData(): SessionData {
  const ctx = useContext(SessionDataContext);
  if (!ctx) throw new Error('useSessionData debe usarse dentro de <SessionDataProvider>');
  return ctx;
}
