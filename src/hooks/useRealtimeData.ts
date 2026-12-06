import { useEffect, useState } from 'react';
import { FirestoreService } from '../firebase/firestoreService';
import type {
  FirestoreSession,
  FirestoreMember,
  FirestoreElection,
} from '../firebase/firestoreService';
import type { Unsubscribe } from 'firebase/firestore';

/**
 * Las suscripciones informan del error (p. ej. permiso denegado por las reglas) en vez de dejar
 * la pantalla cargando para siempre: se marca como lista y se expone `error`.
 */

// Hook para escuchar las sesiones del administrador: las propias (`createdBy`) o todas (superadmin: null).
// Las reglas de Firestore exigen que la consulta de un admin esté filtrada por su `createdBy`.
export const useRealtimeSessions = (enabled: boolean = true, createdBy: string | null = null) => {
  const [sessions, setSessions] = useState<{ [key: string]: FirestoreSession }>({});
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSessions({});
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsubscribe = FirestoreService.subscribeToSessions(
      createdBy,
      (updatedSessions) => {
        setSessions(updatedSessions);
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [enabled, createdBy]);

  return { sessions, loading, error };
};

export interface RealtimeSessionOptions {
  /** Suscribirse a los miembros (solo administradores; los votantes no pueden leerlos). */
  members?: boolean;
}

// Hook para escuchar cambios en una sesión específica (incluyendo miembros y elecciones).
// `membersReady` / `electionsReady` indican que ya llegó el primer snapshot de esa colección,
// para distinguir "aún cargando" de "realmente vacío".
export const useRealtimeSession = (sessionId: string | null, options: RealtimeSessionOptions = {}) => {
  const withMembers = options.members !== false;
  const [session, setSession] = useState<FirestoreSession | null>(null);
  const [members, setMembers] = useState<FirestoreMember[]>([]);
  const [elections, setElections] = useState<{ [key: string]: FirestoreElection }>({});
  const [sessionReady, setSessionReady] = useState(false);
  const [membersReady, setMembersReady] = useState(false);
  const [electionsReady, setElectionsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSessionReady(false);
    setMembersReady(!withMembers);
    setElectionsReady(false);
    setError(null);
    if (!sessionId) {
      setSession(null);
      setMembers([]);
      setElections({});
      return;
    }

    const unsubscribes: Unsubscribe[] = [];
    const fail = (markReady: () => void) => (err: Error) => {
      setError(err.message);
      markReady();
    };

    unsubscribes.push(
      FirestoreService.subscribeToSession(
        sessionId,
        (updatedSession) => {
          setSession(updatedSession);
          setSessionReady(true);
        },
        fail(() => setSessionReady(true))
      )
    );

    if (withMembers) {
      unsubscribes.push(
        FirestoreService.subscribeToMembers(
          sessionId,
          (updatedMembers) => {
            setMembers(updatedMembers);
            setMembersReady(true);
          },
          fail(() => setMembersReady(true))
        )
      );
    } else {
      setMembers([]);
    }

    unsubscribes.push(
      FirestoreService.subscribeToElections(
        sessionId,
        (updatedElections) => {
          setElections(updatedElections);
          setElectionsReady(true);
        },
        fail(() => setElectionsReady(true))
      )
    );

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [sessionId, withMembers]);

  const loading = !!sessionId && !(sessionReady && membersReady && electionsReady);
  return { session, members, elections, loading, membersReady, electionsReady, error };
};

// Hook para escuchar los votos de una sesión (solo administradores; los votantes usan getMyVotes).
export const useRealtimeVotes = (sessionId: string | null, enabled: boolean = true) => {
  const [votes, setVotes] = useState<{ [voterKey: string]: { [electionId: string]: string[] } }>({});
  const [loading, setLoading] = useState(!!sessionId && enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId || !enabled) {
      setVotes({});
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubscribe = FirestoreService.subscribeToVotes(
      sessionId,
      (updatedVotes) => {
        setVotes(updatedVotes);
        setLoading(false);
        setError(null);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [sessionId, enabled]);

  return { votes, loading, error };
};
