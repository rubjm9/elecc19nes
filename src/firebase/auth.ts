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
} as const;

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
  | { accredited: true; sessionId: string; memberId: string; voterKey: string }
  | { accredited: false };

/**
 * Acceso de votante: usuario anónimo nuevo + canje de la clave en el servidor, que asigna los
 * claims de votante. Se fuerza la renovación del token para que las reglas y las Functions los vean.
 */
export async function signInVoter(key: string): Promise<VoterSignInResult> {
  await signOutAll();
  const cred = await signInAnonymously(auth);
  const res = await callRedeemVoterKey({ key });
  if (!res.data.accredited || !res.data.sessionId || !res.data.memberId || !res.data.voterKey) {
    await signOut(auth);
    return { accredited: false };
  }
  await cred.user.getIdToken(true);
  return {
    accredited: true,
    sessionId: res.data.sessionId,
    memberId: res.data.memberId,
    voterKey: res.data.voterKey,
  };
}
