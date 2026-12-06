import { useCallback, useEffect, useState } from 'react';
import { FirestoreService } from '../firebase/firestoreService';
import { signInAdmin, signInVoter, signOutAll, AUTH_ERRORS } from '../firebase/auth';
import { getRejectionReason } from '../firebase/functions';
import { ERROR_MESSAGES } from '../constants';
import { normalizeVoterKey } from '../utils';
import { voteErrorMessage } from '../utils/rejectionMessages';
import { VOTE_CONFIRM_TIMEOUT_ERROR } from '../firebase/firestoreService';
import type { User } from '../types';

export interface VoterIdentity {
  sessionId: string;
  voterKey: string;
}

const LOGIN_ERRORS: { [reason: string]: string } = {
  INVALID_KEY: ERROR_MESSAGES.INVALID_VOTER_KEY,
  RATE_LIMITED: 'Demasiados intentos fallidos. Espera unos minutos y vuelve a intentarlo.',
  VOTER_KEY_AMBIGUOUS: 'Esta clave no se puede usar. Acércate al punto de registro para que te asignen otra.',
};

/**
 * Identidad de la persona que usa la app: administrador (email/contraseña) o votante (clave).
 * Solo guarda quién es; los datos de la sesión los carga SessionDataProvider.
 */
export function useAuthFlow() {
  const [user, setUser] = useState<User | null>(null);
  const [voter, setVoter] = useState<VoterIdentity | null>(null);
  const [ownVotes, setOwnVotes] = useState<{ [electionId: string]: string[] }>({});
  const [loading, setLoading] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [error, setError] = useState('');

  // Al cargar la app se parte siempre sin sesión de Auth (recargar vuelve a la portada).
  useEffect(() => {
    signOutAll()
      .catch((e) => {
        console.error('Error initializing app:', e);
        setError('Error al inicializar la aplicación');
      })
      .finally(() => setInitializing(false));
  }, []);

  // El error de acceso es un aviso puntual en la portada / login.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(''), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  const reset = useCallback(() => {
    setUser(null);
    setVoter(null);
    setOwnVotes({});
  }, []);

  const loginVoter = useCallback(async (rawKey: string): Promise<boolean> => {
    try {
      setLoading(true);
      reset();
      // Canje de la clave en el servidor: asigna los claims de votante a un usuario anónimo.
      const res = await signInVoter(normalizeVoterKey(rawKey));
      if (!res.accredited) {
        setError(ERROR_MESSAGES.NOT_ACCREDITED);
        return false;
      }
      setOwnVotes(await FirestoreService.getMyVotes());
      setVoter({ sessionId: res.sessionId, voterKey: res.voterKey });
      setError('');
      return true;
    } catch (e) {
      console.error('Error during voter login:', e);
      await signOutAll().catch(() => undefined);
      setError(LOGIN_ERRORS[getRejectionReason(e) ?? ''] ?? 'Error al iniciar sesión');
      return false;
    } finally {
      setLoading(false);
    }
  }, [reset]);

  const loginAdmin = useCallback(async (email: string, password: string): Promise<boolean> => {
    try {
      setLoading(true);
      reset();
      setUser(await signInAdmin(email, password));
      setError('');
      return true;
    } catch (e) {
      console.error('Error during admin login:', e);
      setError(
        e instanceof Error && e.message === AUTH_ERRORS.NOT_ADMIN
          ? 'Esta cuenta no tiene permisos de administración.'
          : ERROR_MESSAGES.INVALID_CREDENTIALS
      );
      return false;
    } finally {
      setLoading(false);
    }
  }, [reset]);

  const logout = useCallback(() => {
    reset();
    signOutAll().catch((e) => console.error('Error signing out:', e));
  }, [reset]);

  /** Registra el voto en el servidor. Devuelve el mensaje de error, o null si se registró. */
  const castVote = useCallback(async (electionId: string, selections: string[]): Promise<string | null> => {
    try {
      await FirestoreService.castVote({ electionId, selections });
      setOwnVotes((prev) => ({ ...prev, [electionId]: selections }));
      return null;
    } catch (e) {
      console.error('Error casting vote:', e);
      return voteErrorMessage(e, VOTE_CONFIRM_TIMEOUT_ERROR);
    }
  }, []);

  return { user, voter, ownVotes, loading, initializing, error, loginVoter, loginAdmin, logout, castVote };
}
