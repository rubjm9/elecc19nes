import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import app from './config';
import './appCheck';

/** Misma región que las Cloud Functions desplegadas (functions/src/index.ts). */
export const functions = getFunctions(app, 'europe-west1');

if (import.meta.env.VITE_USE_FUNCTIONS_EMULATOR === 'true') {
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export interface ElectionRequest {
  sessionId: string;
  electionId: string;
}

/** La identidad del votante (sesión y clave) la toma el servidor de sus claims de Auth. */
export interface CastVoteRequest {
  electionId: string;
  selections: string[];
}

export interface AdminSummary {
  uid: string;
  email: string | null;
  name: string;
  role: 'admin' | 'superadmin';
  username: string;
}

export const callOpenElection = httpsCallable<
  ElectionRequest,
  { status: string; eligibleIds: string[]; resolvedWithoutVote: boolean; electedIds?: string[] }
>(functions, 'openElection');
export const callCloseElection = httpsCallable<
  ElectionRequest,
  { status: string; alreadyClosed: boolean; tiebreakerId?: string | null }
>(functions, 'closeElection');
export const callCastVote = httpsCallable<CastVoteRequest, { voteId: string }>(functions, 'castVote');
export const callGetMyVotes = httpsCallable<void, { votes: { [electionId: string]: string[] } }>(functions, 'getMyVotes');
export const callRedeemVoterKey = httpsCallable<
  { key: string },
  { accredited: boolean; sessionId: string | null; memberId: string | null; voterKey?: string }
>(functions, 'redeemVoterKey');
export const callDeleteSession = httpsCallable<{ sessionId: string }, unknown>(functions, 'deleteSession');
export const callDeleteElection = httpsCallable<{ electionId: string; sessionId?: string }, unknown>(functions, 'deleteElection');
export const callReorderElections = httpsCallable<
  { sessionId: string; electionIds: string[] },
  { electionOrder: string[] }
>(functions, 'reorderElections');
export const callDeleteMember = httpsCallable<{ memberId: string }, { votes: number; deleted: boolean }>(
  functions,
  'deleteMember'
);
export const callAllocateVoterKeys = httpsCallable<{ count: number }, { keys: string[] }>(
  functions,
  'allocateVoterKeys'
);
export const callListAdmins = httpsCallable<void, { admins: AdminSummary[] }>(functions, 'listAdmins');
export const callCreateAdmin = httpsCallable<{ email: string; password: string; name: string }, { uid: string }>(
  functions,
  'createAdmin'
);
export const callDeleteAdmin = httpsCallable<{ uid: string }, { uid: string }>(functions, 'deleteAdmin');

/** Motivo de rechazo enviado por el servidor (`details.reason`), si lo hay. */
export function getRejectionReason(error: unknown): string | null {
  const details = (error as { details?: { reason?: unknown } } | null)?.details;
  return typeof details?.reason === 'string' ? details.reason : null;
}
