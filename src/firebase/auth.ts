import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  connectAuthEmulator,
} from 'firebase/auth';
import app from './config';
import './appCheck';
import { callRedeemVoterKey } from './functions';
import { claimsMatchVoter } from '../utils/voterIdentity';

export const auth = getAuth(app);

if (import.meta.env.VITE_USE_AUTH_EMULATOR === 'true') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

export type AdminRole = 'admin' | 'superadmin';

export interface AdminIdentity {
  uid: string;
  email: string;
  name: string;
  role: AdminRole;
  /** Nombre con el que se comparan las sesiones creadas (createdBy); el usuario antiguo si se migró. */
  username: string;
}

/** Error con código legible por la UI. */
export const AUTH_ERRORS = {
  NOT_ADMIN: 'NOT_ADMIN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  /** Otra pestaña cambió la sesión de Auth mientras se canjeaba la clave, o el token no trae los claims esperados. */
  SESSION_SUPERSEDED: 'SESSION_SUPERSEDED',
} as const;

/** uid de la sesión de Auth actual (null si no hay). */
export function currentAuthUid(): string | null {
  return auth.currentUser?.uid ?? null;
}

/** Cierra cualquier sesión de Auth (votante o administrador). */
export async function signOutAll(): Promise<void> {
  if (auth.currentUser) await signOut(auth);
}

/**
 * Acceso de administrador con email/contraseña. Exige el claim role 'admin' | 'superadmin';
 * si no lo tiene, cierra la sesión y lanza NOT_ADMIN.
 */
export async function signInAdmin(email: string, password: string): Promise<AdminIdentity> {
  await signOutAll();
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const token = await cred.user.getIdTokenResult(true);
    const role = token.claims.role;
    if (role !== 'admin' && role !== 'superadmin') {
      await signOut(auth);
      throw new Error(AUTH_ERRORS.NOT_ADMIN);
    }
    const userEmail = cred.user.email ?? email.trim();
    return {
      uid: cred.user.uid,
      email: userEmail,
      name: cred.user.displayName || userEmail,
      role,
      username: typeof token.claims.username === 'string' ? token.claims.username : userEmail,
    };
  } catch (error) {
    if (error instanceof Error && error.message === AUTH_ERRORS.NOT_ADMIN) throw error;
    throw new Error(AUTH_ERRORS.INVALID_CREDENTIALS);
  }
}

export type VoterSignInResult =
  | { accredited: true; uid: string; sessionId: string; memberId: string; voterKey: string }
  | { accredited: false };

/**
 * Acceso de votante en un navegador que puede ser compartido (una persona cierra sesión y otra
 * entra con su propia clave):
 *  1. `signOutAll()` descarta la sesión anterior, con sus claims y su token;
 *  2. `signInAnonymously()` crea un usuario NUEVO (otro uid) sin claims heredados;
 *  3. el servidor canjea la clave y asigna los claims a ese uid;
 *  4. se fuerza la renovación del token y se comprueba que trae exactamente los claims del
 *     votante, para que las reglas y las Functions lo vean; si no, se cierra la sesión.
 */
export async function signInVoter(key: string): Promise<VoterSignInResult> {
  await signOutAll();
  const cred = await signInAnonymously(auth);
  const res = await callRedeemVoterKey({ key });
  // Si otra pestaña cambió la sesión de Auth mientras se canjeaba la clave, este login ya no vale.
  if (auth.currentUser?.uid !== cred.user.uid) throw new Error(AUTH_ERRORS.SESSION_SUPERSEDED);
  if (!res.data.accredited || !res.data.sessionId || !res.data.memberId || !res.data.voterKey) {
    await signOut(auth);
    return { accredited: false };
  }
  const voter = { sessionId: res.data.sessionId, memberId: res.data.memberId, voterKey: res.data.voterKey };
  const token = await cred.user.getIdTokenResult(true);
  if (auth.currentUser?.uid !== cred.user.uid) throw new Error(AUTH_ERRORS.SESSION_SUPERSEDED);
  if (!claimsMatchVoter(token.claims, voter)) {
    await signOut(auth);
    throw new Error(AUTH_ERRORS.SESSION_SUPERSEDED);
  }
  return { accredited: true, uid: cred.user.uid, ...voter };
}
