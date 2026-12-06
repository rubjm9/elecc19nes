import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import app from './config';

/** Misma región que las Cloud Functions desplegadas (functions/src/index.ts). */
export const functions = getFunctions(app, 'europe-west1');

if (import.meta.env.VITE_USE_FUNCTIONS_EMULATOR === 'true') {
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export interface ElectionRequest {
  sessionId: string;
  electionId: string;
}

export interface CastVoteRequest extends ElectionRequest {
  voterKey: string;
  selections: string[];
}

export const callOpenElection = httpsCallable<ElectionRequest, { status: string; eligibleNames: string[] }>(
  functions,
  'openElection'
);
export const callCloseElection = httpsCallable<
  ElectionRequest,
  { status: string; alreadyClosed: boolean; tiebreakerId?: string | null }
>(functions, 'closeElection');
export const callCastVote = httpsCallable<CastVoteRequest, { voteId: string }>(functions, 'castVote');

/** Motivo de rechazo enviado por el servidor (`details.reason`), si lo hay. */
export function getRejectionReason(error: unknown): string | null {
  const details = (error as { details?: { reason?: unknown } } | null)?.details;
  return typeof details?.reason === 'string' ? details.reason : null;
}
