import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { FirestoreService } from '../firebase/firestoreService';
import { auth, currentAuthUid, signInAdmin, signInVoter, signOutAll, AUTH_ERRORS } from '../firebase/auth';
import { getRejectionReason } from '../firebase/functions';
import { ERROR_MESSAGES } from '../constants';
import { normalizeVoterKey } from '../utils';
import { identityLost } from '../utils/voterIdentity';
import { voteErrorMessage } from '../utils/rejectionMessages';
import { VOTE_CONFIRM_TIMEOUT_ERROR } from '../firebase/firestoreService';
import type { User } from '../types';

export interface VoterIdentity {
  sessionId: string;
  voterKey: string;
}

const SESSION_LOST_MESSAGE = 'Tu sesión se ha cerrado (se usó otra pestaña del navegador). Vuelve a entrar con tu clave.';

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
  // uid de Auth de la persona que ve la pantalla. Auth se comparte entre pestañas: si otra pestaña
  // cierra sesión o entra con otra clave, esta pantalla deja de ser suya (ver el listener de abajo).
  const identityUid = useRef<string | null>(null);
  const loggingIn = useRef(false);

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
    identityUid.current = null;
    setUser(null);
    setVoter(null);
    setOwnVotes({});
  }, []);

  // Si la sesión de Auth cambia por debajo (otra pestaña), se vuelve a la portada sin conservar nada.
  useEffect(() => {
    return onAuthStateChanged(auth, (current) => {
      if (identityLost(identityUid.current, current?.uid ?? null)) {
        reset();
        setError(SESSION_LOST_MESSAGE);
      }
    });
  }, [reset]);

  const loginVoter = useCallback(async (rawKey: string): Promise<boolean> => {
    if (loggingIn.current) return false;
    loggingIn.current = true;
    try {
      setLoading(true);
      reset();
      // Canje de la clave en el servidor: asigna los claims de votante a un usuario anónimo.
      const res = await signInVoter(normalizeVoterKey(rawKey));
      if (!res.accredited) {
        setError(ERROR_MESSAGES.NOT_ACCREDITED);
        return false;
      }
      const votes = await FirestoreService.getMyVotes();
      if (currentAuthUid() !== res.uid) throw new Error(AUTH_ERRORS.SESSION_SUPERSEDED);
      setOwnVotes(votes);
      identityUid.current = res.uid;
      setVoter({ sessionId: res.sessionId, voterKey: res.voterKey });
      setError('');
      return true;
    } catch (e) {
      console.error('Error during voter login:', e);
      if (e instanceof Error && e.message === AUTH_ERRORS.SESSION_SUPERSEDED) {
        // Otra pestaña tomó la sesión de Auth: no se cierra, sería cerrar la de otra persona.
        setError(SESSION_LOST_MESSAGE);
        return false;
      }
      identityUid.current = null;
      await signOutAll().catch(() => undefined);
      setError(LOGIN_ERRORS[getRejectionReason(e) ?? ''] ?? 'Error al iniciar sesión');
      return false;
    } finally {
      loggingIn.current = false;
      setLoading(false);
    }
  }, [reset]);

  const loginAdmin = useCallback(async (email: string, password: string): Promise<boolean> => {
    try {
      setLoading(true);
      reset();
      const admin = await signInAdmin(email, password);
      identityUid.current = admin.uid;
      setUser(admin);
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
    // Primero se olvida la identidad (así el listener no lo toma por una pérdida) y luego se cierra Auth.
    reset();
    signOutAll().catch((e) => console.error('Error signing out:', e));
  }, [reset]);

  /** Registra el voto en el servidor. Devuelve el mensaje de error, o null si se registró. */
  const castVote = useCallback(async (electionId: string, selections: string[]): Promise<string | null> => {
    // El servidor identifica por el token: si la sesión de Auth ya no es la de esta pantalla, el voto
    // se registraría a nombre de otra persona. Se corta antes de enviarlo.
    if (identityLost(identityUid.current, currentAuthUid())) {
      reset();
      setError(SESSION_LOST_MESSAGE);
      return SESSION_LOST_MESSAGE;
    }
    try {
      await FirestoreService.castVote({ electionId, selections });
      setOwnVotes((prev) => ({ ...prev, [electionId]: selections }));
      return null;
    } catch (e) {
      console.error('Error casting vote:', e);
      return voteErrorMessage(e, VOTE_CONFIRM_TIMEOUT_ERROR);
    }
  }, [reset]);

  return { user, voter, ownVotes, loading, initializing, error, loginVoter, loginAdmin, logout, castVote };
}
