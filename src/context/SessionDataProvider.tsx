import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { useRealtimeSession, useRealtimeVotes } from '../hooks/useRealtimeData';
import { getElectionsOrdered } from '../utils/electionOrdering';
import { normalizeElection, normalizeVotesMap } from '../utils/memberIdentity';
import type { Election, VotesMap } from '../types';
import { SessionDataContext } from './sessionDataContext';
import type { SessionData } from './sessionDataContext';

interface Props {
  sessionId: string;
  mode: 'admin' | 'voter';
  /** Votante: su clave y sus votos (los votantes no pueden leer la colección votes). */
  voterKey?: string;
  ownVotes?: { [electionId: string]: string[] };
  children: ReactNode;
}

/**
 * Única fuente de datos en vivo de una sesión: una sola suscripción a sesión, elecciones, censo
 * y votos por pantalla/contexto, que se cancela al desmontar. Las pantallas hijas la leen con
 * `useSessionData()` en lugar de abrir listeners propios.
 */
export function SessionDataProvider({ sessionId, mode, voterKey, ownVotes, children }: Props) {
  const isAdmin = mode === 'admin';
  const realtime = useRealtimeSession(sessionId, { members: isAdmin });
  const realtimeVotes = useRealtimeVotes(sessionId, isAdmin);
  const { session, members, elections: rawElections } = realtime;

  const elections = useMemo(() => {
    const out: { [id: string]: Election } = {};
    for (const [id, e] of Object.entries(rawElections)) out[id] = normalizeElection({ ...e, id }, members);
    return out;
  }, [rawElections, members]);

  const electionOrder = session?.electionOrder ?? null;
  const electionsList = useMemo(() => getElectionsOrdered(elections, electionOrder), [elections, electionOrder]);

  const votes = useMemo<VotesMap>(() => {
    if (isAdmin) return normalizeVotesMap(realtimeVotes.votes, members);
    return voterKey ? { [voterKey]: ownVotes ?? {} } : {};
  }, [isAdmin, realtimeVotes.votes, members, voterKey, ownVotes]);

  const value = useMemo<SessionData>(
    () => ({
      sessionId,
      mode,
      session,
      members,
      elections,
      electionsList,
      votes,
      view: { elections, members, electionOrder },
      ready: !realtime.loading && !(isAdmin && realtimeVotes.loading),
      error: realtime.error ?? realtimeVotes.error,
    }),
    [sessionId, mode, session, members, elections, electionsList, votes, electionOrder, realtime.loading, realtime.error, isAdmin, realtimeVotes.loading, realtimeVotes.error]
  );

  return <SessionDataContext.Provider value={value}>{children}</SessionDataContext.Provider>;
}
