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

// Hook para escuchar cambios en todas las sesiones (solo administradores).
export const useRealtimeSessions = (enabled: boolean = true) => {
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
  }, [enabled]);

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

// Hook para escuchar cambios en votos (solo administradores; los votantes usan getMyVotes).
export const useRealtimeVotes = (sessionId: string | null, electionId?: string | null, enabled: boolean = true) => {
  const [votes, setVotes] = useState<{ [voterKey: string]: { [electionId: string]: string[] } }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId || !enabled) {
      setVotes({});
      setLoading(false);
      return;
    }

    setLoading(true);
    let unsubscribe: Unsubscribe;
    const onError = (err: Error) => {
      setError(err.message);
      setLoading(false);
    };

    if (electionId) {
      unsubscribe = FirestoreService.subscribeToVotesByElection(
        electionId,
        (electionVotes) => {
          const formattedVotes: { [voterKey: string]: { [electionId: string]: string[] } } = {};
          Object.entries(electionVotes).forEach(([voterKey, selections]) => {
            formattedVotes[voterKey] = { [electionId]: selections };
          });
          setVotes(formattedVotes);
          setLoading(false);
          setError(null);
        },
        onError
      );
    } else {
      unsubscribe = FirestoreService.subscribeToVotes(
        sessionId,
        (updatedVotes) => {
          setVotes(updatedVotes);
          setLoading(false);
          setError(null);
        },
        onError
      );
    }

    return () => {
      unsubscribe();
    };
  }, [sessionId, electionId, enabled]);

  return { votes, loading, error };
};

// Hook para escuchar cambios en elecciones de una sesión
export const useRealtimeElections = (sessionId: string | null) => {
  const [elections, setElections] = useState<{ [key: string]: FirestoreElection }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);

  useEffect(() => {
    if (!sessionId) {
      setElections({});
      setLoading(false);
      setIsSubscribed(false);
      return;
    }

    setLoading(true);
    setIsSubscribed(false);

    const unsubscribe = FirestoreService.subscribeToElections(
      sessionId,
      (updatedElections) => {
        setElections(updatedElections);
        setLoading(false);
        setIsSubscribed(true);
        setError(null);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
      setIsSubscribed(false);
    };
  }, [sessionId]);

  return { elections, loading, error, isSubscribed };
};
